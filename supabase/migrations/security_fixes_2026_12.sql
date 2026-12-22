-- ============================================================
-- Correções de segurança — auditoria de 12/2026 (parte 1: sem risco)
-- STATUS: APLICADO em produção em 22/12/2026 (SQL Editor) e conferido.
-- Projeto Supabase: succhmnbajvbpmoqrktq
--
-- COMO APLICAR: cole TODO este arquivo no SQL Editor do Supabase Dashboard
-- e execute. É transacional (tudo-ou-nada) e idempotente (pode rodar 2x).
--
-- Nada aqui muda o que um usuário legítimo consegue fazer. As partes que
-- pedem teste ficam em arquivos separados:
--   admin_hardening_2026_12.sql          (allowlist de admin no servidor + PIN)
--   security_fixes_2026_12_storage.sql   (leitura do bucket teachings)
-- ============================================================
BEGIN;

-- ------------------------------------------------------------
-- 1. Tabela de backup exposta pela API
--
-- migrate_poem_saves_to_favorites.sql criou public._backup_poem_saves_20260705
-- como cópia de user_highlights. Tabela nova em `public` nasce SEM RLS e com
-- permissão para anon/authenticated, ou seja, legível pela API com a chave
-- pública. Fechamos sem apagar; o DROP fica no fim do arquivo, para rodar
-- quando o backup não for mais necessário.
-- ------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public._backup_poem_saves_20260705') IS NOT NULL THEN
    ALTER TABLE public._backup_poem_saves_20260705 ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public._backup_poem_saves_20260705 FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- ------------------------------------------------------------
-- 2. site_events_retention() chamável por qualquer um
--
-- Função SECURITY DEFINER sem REVOKE: o Postgres dá EXECUTE a PUBLIC, então
-- a chave pública conseguia disparar a agregação + DELETE via /rpc. O pg_cron
-- roda como postgres e não é afetado.
-- ------------------------------------------------------------
DO $$
BEGIN
  IF to_regprocedure('public.site_events_retention()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.site_events_retention() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- ------------------------------------------------------------
-- 3. Teto de tamanho nos eventos anônimos
--
-- O INSERT de site_events / johrei_visits é aberto a anon (WITH CHECK true)
-- e os campos de texto não tinham limite: dava para inflar o banco. Os tetos
-- abaixo são folgados (um evento real tem poucas centenas de bytes).
-- NOT VALID: vale para linhas novas e não falha por causa das antigas.
-- Antes de aplicar, se quiser conferir a folga:
--   select max(pg_column_size(props)), max(length(path)) from public.site_events;
-- ------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.site_events') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'site_events_size_chk') THEN
    ALTER TABLE public.site_events
      ADD CONSTRAINT site_events_size_chk
      CHECK (pg_column_size(props) <= 8192 AND coalesce(length(path), 0) <= 2048)
      NOT VALID;
  END IF;

  IF to_regclass('public.johrei_visits') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'johrei_visits_size_chk') THEN
    ALTER TABLE public.johrei_visits
      ADD CONSTRAINT johrei_visits_size_chk
      CHECK (length(path) <= 2048
             AND coalesce(length(referrer), 0)   <= 2048
             AND coalesce(length(user_agent), 0) <= 1024
             AND coalesce(length(lang), 0)       <= 64
             AND coalesce(length(viewport), 0)   <= 64)
      NOT VALID;
  END IF;
END $$;

-- ------------------------------------------------------------
-- 4. RPCs de busca: reafirmar SECURITY DEFINER e tirar o anon
--
-- É o conteúdo de scripts/fix_search_rpcs_security_definer.sql (03/07/2026),
-- agora dentro de migrations/ e sem depender da assinatura exata: qualquer
-- CREATE OR REPLACE dessas funções feito depois volta a SECURITY INVOKER (e a
-- busca fica vazia para quem não é admin) ou devolve EXECUTE ao anon. Rodar
-- este bloco de novo conserta os dois casos.
-- ------------------------------------------------------------
DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('random_teaching', 'search_teachings', 'search_teachings_hybrid',
                         'search_teachings_literal', 'suggest_teachings')
  LOOP
    EXECUTE format('ALTER FUNCTION %s SECURITY DEFINER', f);
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, extensions', f);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- ------------------------------------------------------------
-- 5. Signup não define o próprio cargo (reafirmação)
--
-- Igual ao M2 de security_fixes_2026_06.sql. Repetido aqui porque
-- handle_new_user_and_reconcile.sql trazia a versão antiga, que copiava o
-- cargo do metadata do cliente; se aquele arquivo foi reaplicado depois de
-- junho, a falha voltou. Rodar de novo não custa nada.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.user_profiles (id, display_name, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'display_name', 'Usuario'),
    'user'   -- NUNCA confiar no metadata do cliente para o cargo
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

COMMIT;

-- ============================================================
-- DEPOIS DE APLICAR — conferências (rode separadamente)
--
-- a) Tabelas de `public` sem RLS (o esperado é lista vazia):
--      select tablename from pg_tables where schemaname = 'public' and not rowsecurity;
--
-- b) RPCs de busca: todas DEFINER, nenhuma com anon:
--      select p.proname, p.prosecdef, p.proconfig,
--             has_function_privilege('anon', p.oid, 'execute') as anon_executa
--        from pg_proc p
--       where p.pronamespace = 'public'::regnamespace
--         and p.proname in ('random_teaching','search_teachings','search_teachings_hybrid',
--                           'search_teachings_literal','suggest_teachings','handle_new_user',
--                           'site_events_retention');
--
-- c) Funções SECURITY DEFINER que o anon ainda consegue chamar (revisar uma a uma;
--    as de analytics público e de login são esperadas):
--      select p.oid::regprocedure
--        from pg_proc p
--       where p.pronamespace = 'public'::regnamespace and p.prosecdef
--         and has_function_privilege('anon', p.oid, 'execute');
--
-- d) Contas admin que não deveriam existir:
--      select id, display_name, role from public.user_profiles where role = 'admin';
--
-- e) Quando o backup dos poemas não for mais necessário:
--      drop table if exists public._backup_poem_saves_20260705;
-- ============================================================
