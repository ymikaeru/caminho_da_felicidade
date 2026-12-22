-- ============================================================
-- Admin: allowlist valendo no servidor + PIN com limite de tentativas
-- STATUS: APLICADO em produção em 22/12/2026 (SQL Editor) e conferido.
-- Auditoria de 12/2026 (parte 2). Projeto Supabase: succhmnbajvbpmoqrktq
--
-- O QUE MUDA
--   1. is_admin() passa a exigir role='admin' E estar na allowlist. Antes a
--      allowlist só decidia se o modal do PIN abria; toda policy, RPC e Edge
--      Function administrativa confiava apenas em role='admin'.
--   2. A allowlist passa a morar em UM lugar: private.allowed_admin_ids().
--   3. is_admin_uid(uuid), para as Edge Functions (que usam service_role e
--      não têm auth.uid()) fazerem a mesma checagem.
--   4. verify_admin_pin: 5 erros seguidos bloqueiam por 15 minutos.
--   5. set_admin_pin: para TROCAR um PIN que já existe, exige o PIN atual
--      (antes essa conferência era feita só no navegador).
--
-- ANTES DE APLICAR — confira quem é admin hoje:
--     select id, display_name, role from public.user_profiles where role = 'admin';
--   Todo admin legítimo precisa estar no array de private.allowed_admin_ids()
--   logo abaixo. Quem tiver role='admin' e ficar FORA da lista perde o acesso
--   administrativo assim que este arquivo rodar (hoje essa pessoa já é barrada
--   no modal do PIN; a diferença é que passa a ser barrada também na API).
--
-- COMO APLICAR: cole TODO este arquivo no SQL Editor e execute. Transacional
-- e idempotente. Depois: publicar o js/admin.js novo e fazer o redeploy das
-- Edge Functions admin-create-user, admin-delete-user, gemini-suggest,
-- gemini-retrad e claude-review (elas funcionam antes e depois; só passam a
-- aplicar a allowlist depois do redeploy).
--
-- SE ALGUÉM ESQUECER O PIN ou ficar bloqueado (SQL Editor, como postgres):
-- o gatilho trg_protect_profile_privileged_cols só deixa mexer em cargo e PIN
-- quando is_admin() é verdadeiro, e o SQL Editor não tem usuário logado. Por
-- isso o update puro falha com "Alteração de cargo ou PIN não é permitida".
-- A transação abaixo se identifica como o próprio admin (só dentro dela) e
-- passa pelo gatilho sem desligá-lo. Ensaiado em produção em 22/12/2026.
--     begin;
--     select set_config('request.jwt.claims',
--       json_build_object('sub', '<uuid>', 'role', 'authenticated')::text, true);
--     update public.user_profiles set admin_pin_hash = null where id = '<uuid>';
--     delete from private.admin_pin_attempts where user_id = '<uuid>';
--     commit;
-- No próximo acesso o painel pede para definir um PIN novo. Para só tirar o
-- bloqueio de 15 minutos, sem zerar o PIN, basta o delete (não precisa do
-- set_config).
--
-- ROLLBACK (volta is_admin() ao que era; o resto pode ficar):
--     create or replace function public.is_admin() returns boolean
--     language sql security definer set search_path = public as $f$
--       select exists (select 1 from user_profiles where id = auth.uid() and role = 'admin');
--     $f$;
-- ============================================================
BEGIN;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- 1. A allowlist, em um lugar só
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.allowed_admin_ids()
RETURNS uuid[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ARRAY[
    '93c85136-5a86-474b-8235-ceb6e7bd6212',  -- Walter Fujii
    '4d3fd723-0ab8-422b-a841-40f63b982127'   -- Michael
  ]::uuid[];
$$;

REVOKE ALL ON FUNCTION private.allowed_admin_ids() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_allowed_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(auth.uid() = ANY (private.allowed_admin_ids()), false);
$$;

REVOKE ALL  ON FUNCTION public.is_allowed_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_allowed_admin() TO authenticated;

-- ------------------------------------------------------------
-- 2. is_admin(): cargo E allowlist
--    coalesce: nunca devolve NULL (em plpgsql, "IF NOT NULL" não entra no IF,
--    e uma checagem "IF NOT is_admin() THEN RAISE" passaria em branco).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    auth.uid() = ANY (private.allowed_admin_ids())
    AND EXISTS (SELECT 1 FROM public.user_profiles WHERE id = auth.uid() AND role = 'admin'),
    false);
$$;

-- 3. A mesma checagem para um uid explícito (Edge Functions, service_role).
CREATE OR REPLACE FUNCTION public.is_admin_uid(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    p_uid = ANY (private.allowed_admin_ids())
    AND EXISTS (SELECT 1 FROM public.user_profiles WHERE id = p_uid AND role = 'admin'),
    false);
$$;

REVOKE ALL  ON FUNCTION public.is_admin_uid(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_uid(uuid) TO service_role;

-- ------------------------------------------------------------
-- 4. Tentativas de PIN
--    Fica em `private`, fora da API: se fosse coluna de user_profiles, o
--    próprio usuário zeraria o contador com um UPDATE no seu perfil.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS private.admin_pin_attempts (
  user_id      uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  fails        int  NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.admin_pin_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.admin_pin_attempts FROM PUBLIC, anon, authenticated;

-- Confere o PIN contando os erros. Uso interno (verify e set).
--   true  = PIN certo (zera o contador)
--   false = PIN errado (conta; no 5º erro bloqueia por 15 min)
--   exceção 'pin_locked' = bloqueado no momento
CREATE OR REPLACE FUNCTION private._check_admin_pin(p_uid uuid, p_pin text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  stored text;
  att    private.admin_pin_attempts%ROWTYPE;
BEGIN
  SELECT * INTO att FROM private.admin_pin_attempts WHERE user_id = p_uid FOR UPDATE;
  IF att.locked_until IS NOT NULL AND att.locked_until > now() THEN
    RAISE EXCEPTION 'pin_locked';
  END IF;

  SELECT admin_pin_hash INTO stored FROM public.user_profiles WHERE id = p_uid;
  IF stored IS NULL OR p_pin IS NULL OR p_pin = '' THEN
    RETURN false;
  END IF;

  IF stored = extensions.crypt(p_pin, stored) THEN
    DELETE FROM private.admin_pin_attempts WHERE user_id = p_uid;
    RETURN true;
  END IF;

  INSERT INTO private.admin_pin_attempts AS a (user_id, fails, locked_until, updated_at)
  VALUES (p_uid, 1, NULL, now())
  ON CONFLICT (user_id) DO UPDATE
     SET fails        = CASE WHEN a.fails + 1 >= 5 THEN 0 ELSE a.fails + 1 END,
         locked_until = CASE WHEN a.fails + 1 >= 5 THEN now() + interval '15 minutes' ELSE NULL END,
         updated_at   = now();
  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION private._check_admin_pin(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.verify_admin_pin(pin text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL OR NOT public.is_admin() THEN
    RETURN false;
  END IF;
  RETURN private._check_admin_pin(uid, pin);
END;
$$;

-- ------------------------------------------------------------
-- 5. set_admin_pin: trocar exige o PIN atual
--    A assinatura ganha um parâmetro; a antiga (text) é removida para o
--    PostgREST não ficar com duas candidatas para { new_pin }.
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.set_admin_pin(text);

CREATE OR REPLACE FUNCTION public.set_admin_pin(new_pin text, old_pin text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid    uuid := auth.uid();
  stored text;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  -- Mantém as duas mensagens que o front já trata.
  IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE id = uid AND role = 'admin') THEN
    RAISE EXCEPTION 'not_admin';
  END IF;
  IF NOT public.is_allowed_admin() THEN
    RAISE EXCEPTION 'admin_not_authorized';
  END IF;

  IF new_pin IS NULL OR new_pin !~ '^[0-9]{4,12}$' THEN
    RAISE EXCEPTION 'invalid_pin_format';
  END IF;

  SELECT admin_pin_hash INTO stored FROM public.user_profiles WHERE id = uid;
  IF stored IS NOT NULL THEN
    IF old_pin IS NULL OR old_pin = '' THEN
      RAISE EXCEPTION 'old_pin_required';
    END IF;
    IF NOT private._check_admin_pin(uid, old_pin) THEN
      -- RETURN (e não RAISE) para o erro contado não ser desfeito pelo rollback.
      RETURN false;
    END IF;
  END IF;

  UPDATE public.user_profiles
     SET admin_pin_hash = extensions.crypt(new_pin, extensions.gen_salt('bf', 10))
   WHERE id = uid;

  RETURN true;
END;
$$;

REVOKE ALL  ON FUNCTION public.set_admin_pin(text, text) FROM PUBLIC;
REVOKE ALL  ON FUNCTION public.verify_admin_pin(text)    FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_admin_pin(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.verify_admin_pin(text)    TO authenticated;

COMMIT;

-- ============================================================
-- DEPOIS DE APLICAR
--   1. Logado como um dos admins da lista, recarregue admin-supabase.html:
--      o PIN deve ser pedido e o painel deve abrir com os dados.
--   2. No console do painel:
--        (await supabase.rpc('is_admin')).data            // true
--        (await supabase.rpc('set_admin_pin', { new_pin: '0000' })).error   // old_pin_required
--   3. Limitação que continua: o PIN protege a TELA do painel. Quem tiver o
--      token de sessão de um admin da lista chama a API sem digitar PIN.
-- ============================================================
