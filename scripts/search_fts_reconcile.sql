-- ============================================================
-- Reconcile Storage → teachings_topics — segredo do webhook
-- ============================================================
-- Webhooks de storage.objects são best-effort. Se algum evento
-- falhar (cold start, blip de rede, erro silencioso), a tabela
-- teachings_topics fica defasada. Um cron (pg_cron) fecha o gap
-- re-disparando a Edge Function sync-teaching-topic via pg_net.
--
-- ⚠️ A função reconcile_teachings_topics() e o agendamento NÃO
-- estão mais aqui. A versão atual (limite de arquivos por execução,
-- cron a cada 2 minutos, embeddings velhos também entram na fila)
-- está em:
--
--   supabase/migrations/teachings_topics_reconcile_throttle.sql
--
-- A versão antiga deste arquivo disparava UMA chamada por arquivo
-- defasado, todas de uma vez, e com ~1500 arquivos derrubou o banco
-- (incidente 13/05 → 02/12/2026). NÃO a recrie: além disso, criar a
-- versão de 1 argumento ao lado da nova deixa
-- `reconcile_teachings_topics()` ambígua e quebra o cron.
--
-- Este arquivo só cria o schema privado com o segredo que o
-- reconcile usa para chamar a função. Rode-o UMA vez (antes da
-- migration) e depois insira o segredo (instruções no fim).
-- ============================================================

-- ------------------------------------------------------------
-- Schema privado para guardar o webhook secret.
-- Negada para anon/authenticated; só service_role e postgres lêem.
-- ------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon;
revoke all on schema private from authenticated;
grant usage on schema private to service_role;

create table if not exists private.app_secrets (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

revoke all on private.app_secrets from public;
revoke all on private.app_secrets from anon;
revoke all on private.app_secrets from authenticated;
grant select, insert, update, delete on private.app_secrets to service_role;

-- ------------------------------------------------------------
-- Helper privado para ler o secret.
-- security definer roda como o owner (postgres), então o RPC pode
-- ler mesmo quando chamado por roles que não têm acesso direto.
-- ------------------------------------------------------------
create or replace function private._sync_webhook_secret()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select value from private.app_secrets where key = 'sync_webhook_secret';
$$;

revoke all on function private._sync_webhook_secret() from public;
revoke all on function private._sync_webhook_secret() from anon;
revoke all on function private._sync_webhook_secret() from authenticated;
-- Apenas as próprias funções definer chamam essa.

-- ============================================================
-- INSTRUÇÕES — rode UMA VEZ depois de aplicar este script:
-- ============================================================
--
-- 1) Insira o webhook secret (use o MESMO valor que está no
--    Supabase Edge Functions secret SYNC_WEBHOOK_SECRET):
--
--    insert into private.app_secrets (key, value)
--    values ('sync_webhook_secret', 'COLE-AQUI-O-SECRET-REAL')
--    on conflict (key) do update set value = excluded.value, updated_at = now();
--
-- 2) Aplique supabase/migrations/teachings_topics_reconcile_throttle.sql
--    (cria a função de reconcile e o cron).
--
-- 3) Dry-run do reconcile (não dispara nada; mostra quantos arquivos
--    estão pendentes):
--
--    select * from public.reconcile_teachings_topics(null, 0);
-- ============================================================
