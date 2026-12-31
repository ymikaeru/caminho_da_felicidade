-- ============================================================
-- Presença e idioma do usuário comum voltam a ser gravados + data de login no admin
-- STATUS: APLICADO em produção em 31/12/2026 e conferido.
-- Projeto Supabase: succhmnbajvbpmoqrktq
-- ============================================================
-- O problema (31/12/2026): user_profiles só tinha regra de UPDATE para admin
-- ("Admins alteram roles de geral"). A regra "Usuarios atualizam proprio perfil",
-- de restore_admin_and_rls.sql, não existia em produção. Com RLS, o UPDATE de quem
-- não passa em regra nenhuma atinge 0 linhas e NÃO dá erro, então falhavam calados:
--   - o sinal de presença (login.js, last_seen_at): quem entrava sem abrir um
--     Ensinamento aparecia no admin como "Nunca acessou";
--   - o idioma escolhido (language.js e login.js, preferred_lang): ficava só no
--     aparelho, não na conta.
-- A abertura de Ensinamento grava last_seen_at por log_access_dedup (SECURITY
-- DEFINER) e nunca foi afetada.
--
-- O que muda:
--   1) o usuário volta a poder atualizar a PRÓPRIA linha, mas só nas colunas que o
--      site grava por ele: last_seen_at e preferred_lang. `role` segue liberado na
--      coluna porque o admin troca o cargo por UPDATE direto (users-permissions.js);
--      quem barra o usuário comum ali é trg_protect_profile_privileged_cols.
--      Nome, datas e hash do PIN deixam de ser graváveis direto pela API. Quem os
--      grava (set_admin_pin, handle_new_user, Edge Functions) usa o dono do banco ou
--      o service_role e não é afetado.
--   2) admin_get_users devolve também last_sign_in_at, o login que o próprio
--      Supabase guarda. Coluna nova no fim: quem já chama a função não quebra.
--
-- Idempotente (pode rodar 2x).
--
-- ROLLBACK:
--     drop policy "Usuarios atualizam proprio perfil" on public.user_profiles;
--     grant update on public.user_profiles to authenticated;
--     -- admin_get_users: rodar de novo a parte 2 de user_lang_preference.sql
-- ============================================================
BEGIN;

-- 1) Só as colunas que o site grava, e só na própria linha -------------------
REVOKE UPDATE ON public.user_profiles FROM authenticated;
GRANT  UPDATE (role, last_seen_at, preferred_lang) ON public.user_profiles TO authenticated;

DROP POLICY IF EXISTS "Usuarios atualizam proprio perfil" ON public.user_profiles;
CREATE POLICY "Usuarios atualizam proprio perfil"
  ON public.user_profiles
  FOR UPDATE
  TO authenticated
  USING      ( auth.uid() = id )
  WITH CHECK ( auth.uid() = id );

-- 2) Data de login na lista de usuários do admin -----------------------------
--    (DROP+CREATE porque o RETURNS TABLE muda.)
DROP FUNCTION IF EXISTS public.admin_get_users();

CREATE FUNCTION public.admin_get_users()
RETURNS TABLE(
  id              uuid,
  display_name    text,
  email           text,
  role            text,
  created_at      timestamptz,
  last_seen_at    timestamptz,
  preferred_lang  text,
  last_sign_in_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id,
    p.display_name,
    u.email::text,
    p.role::text,
    p.created_at,
    p.last_seen_at,
    p.preferred_lang,
    u.last_sign_in_at
  FROM public.user_profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE public.is_admin()
  ORDER BY p.created_at DESC;
$$;

REVOKE ALL ON FUNCTION public.admin_get_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_users() TO authenticated, service_role;

COMMIT;
