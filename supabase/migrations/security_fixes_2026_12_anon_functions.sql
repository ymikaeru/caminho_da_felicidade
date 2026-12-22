-- ============================================================
-- Funções que respondiam sem login e não precisam — auditoria de 12/2026
-- STATUS: APLICADO em produção em 22/12/2026 e conferido.
-- Projeto Supabase: succhmnbajvbpmoqrktq
-- ============================================================
-- Achadas na revisão das 82 funções de `public` executáveis por `anon`.
-- Nenhuma dá acesso a nada, mas as três entregavam informação a quem só
-- tem a chave pública, e o site não chama nenhuma delas:
--
--   popular_searches(int)   termos de busca mais frequentes dos usuários
--                           (agregados, sem nome) — "pânico", "pressão
--                           arterial"... A busca exige login; isto não.
--   is_admin_user_id(uuid)  dizia se um id de usuário é admin.
--   whoami()                função de diagnóstico (papel e claims de quem chama).
--
-- Continuam valendo para quem está logado e para o service_role.
-- popular_searches chama is_admin_user_id por dentro; como é SECURITY
-- DEFINER, quem executa a chamada interna é o dono, e nada quebra.
--
-- ROLLBACK:
--     grant execute on function public.popular_searches(integer) to anon;
--     grant execute on function public.is_admin_user_id(uuid)    to anon;
--     grant execute on function public.whoami()                  to anon;
-- ============================================================
BEGIN;

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.popular_searches(integer)',
    'public.is_admin_user_id(uuid)',
    'public.whoami()'
  ] LOOP
    IF to_regprocedure(f) IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
    END IF;
  END LOOP;
END $$;

COMMIT;

-- Conferir (as três linhas devem dar anon = false, authenticated = true):
--   select p.oid::regprocedure,
--          has_function_privilege('anon', p.oid, 'execute')          as anon,
--          has_function_privilege('authenticated', p.oid, 'execute') as authenticated
--     from pg_proc p
--    where p.pronamespace = 'public'::regnamespace
--      and p.proname in ('popular_searches', 'is_admin_user_id', 'whoami');
