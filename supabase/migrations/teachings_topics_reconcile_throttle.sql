-- ============================================================
-- Reconcile de teachings_topics com limite por execução
-- ============================================================
-- Substitui o reconcile noturno de scripts/search_fts_reconcile.sql.
-- Rodar no SQL Editor do Supabase (papel postgres). Idempotente.
-- Pré-requisito: private.app_secrets + private._sync_webhook_secret()
-- (criados por scripts/search_fts_reconcile.sql), pg_cron e pg_net.
--
-- Por quê (incidente 13/05 → 02/12/2026): com o webhook quebrado, ~1500
-- arquivos ficaram defasados e o reconcile antigo disparava UMA chamada
-- por arquivo defasado, todas de uma vez. O banco é pequeno
-- (max_connections = 60): 40 syncs em paralelo já davam ~40% de
-- statement timeout; 6 por minuto passavam com ~95% de sucesso.
--
-- O que muda:
--   1. Tabela public.teachings_files_sync: um registro por arquivo com
--      o updated_at do Storage da última sync bem-sucedida. A função
--      sync-teaching-topic grava aqui mesmo quando nenhum tópico mudou
--      (metadados tocados), então não precisa regravar as linhas de
--      teachings_topics só para dizer "estou em dia". Também guarda
--      quando o reconcile disparou o arquivo pela última vez (cooldown).
--   2. private.teachings_topics_pending(): a definição ÚNICA de
--      "arquivo pendente" — Storage mais novo que a última sync, OU
--      algum tópico com embedding nulo/velho (texto novo, embedding velho).
--   3. reconcile_teachings_topics(vol_filter, max_files, cooldown):
--      dispara no máximo max_files (padrão 6) por execução, em ordem
--      aleatória (um arquivo que falha sempre não trava a fila), e pula
--      arquivos disparados ou enviados ao Storage há menos de cooldown
--      (padrão 10 min, para não duplicar uma sync que ainda está rodando,
--      inclusive a do próprio webhook).
--   4. Cron a cada 2 minutos (antes: 04:00 UTC uma vez por dia).
--      6 arquivos / 2 min = até 180 arquivos/hora; 1500 em ~8h.
--   5. Remove o job temporário 'resync-backlog-temp' (incidente de
--      02/12/2026), que este reconcile substitui.
--
-- Deploy: aplicar ESTA migration e logo depois fazer deploy da
-- sync-teaching-topic nova (que grava em teachings_files_sync).
-- Ver o plano no PR / ARCHITECTURE.md §3.3.
-- ============================================================


-- ------------------------------------------------------------
-- 1) Estado de sync por arquivo
-- ------------------------------------------------------------
create table if not exists public.teachings_files_sync (
  vol text not null,
  file text not null,
  -- updated_at do objeto no Storage na última sync bem-sucedida
  source_updated_at timestamptz,
  -- quando a sync-teaching-topic terminou essa sync
  synced_at timestamptz,
  -- quantos tópicos indexáveis o arquivo tinha nessa sync
  topics integer,
  -- última vez que o reconcile disparou este arquivo (cooldown)
  dispatched_at timestamptz,
  constraint teachings_files_sync_pkey primary key (vol, file)
);

comment on table public.teachings_files_sync is
  'Estado de sync Storage → teachings_topics por arquivo. Escrita: sync-teaching-topic '
  '(service_role) e reconcile_teachings_topics(). Sem acesso para anon/authenticated.';

-- RLS ligado e sem policy: só service_role (bypassa RLS) e postgres.
alter table public.teachings_files_sync enable row level security;
revoke all on public.teachings_files_sync from public;
revoke all on public.teachings_files_sync from anon;
revoke all on public.teachings_files_sync from authenticated;
grant select, insert, update, delete on public.teachings_files_sync to service_role;


-- ------------------------------------------------------------
-- 2) Quais arquivos estão pendentes (definição única)
-- ------------------------------------------------------------
-- Usada pelo reconcile e pelo diagnóstico (scripts/search_fts_sync_diag.sql).
-- Para ver tudo, no SQL Editor:
--   select * from private.teachings_topics_pending() order by obj_ts desc;
--
-- storage_newer: o objeto no Storage é mais novo que a última sync
--   (teachings_files_sync.source_updated_at, ou o maior source_updated_at
--   das linhas, o que for maior). Tolerância de 1 ms: a API REST do Storage
--   trunca em ms e storage.objects.updated_at tem µs.
-- stale_embeddings: tópicos com embedding nulo, embedding_updated_at nulo
--   ou embedding_updated_at < source_updated_at. MESMO critério de
--   embeddingIsStale() em supabase/functions/_shared/topic_sync_plan.mjs.
-- ready: não foi disparado pelo reconcile nos últimos `cooldown` E o objeto
--   não foi enviado ao Storage nos últimos `cooldown` (upload recente: o
--   webhook já está sincronizando; disparar de novo duplicaria a Voyage).
create or replace function private.teachings_topics_pending(
  vol_filter text default null,
  cooldown interval default interval '10 minutes'
)
returns table(
  name text,
  vol text,
  file text,
  obj_ts timestamptz,
  synced_ts timestamptz,
  storage_newer boolean,
  stale_embeddings bigint,
  topics bigint,
  dispatched_at timestamptz,
  ready boolean
)
language sql
stable
set search_path = ''
as $$
  with objs as (
    select o.name,
           o.updated_at as obj_ts,
           substring(o.name from '^(mioshiec[1-9])/') as v,
           substring(o.name from '^mioshiec[1-9]/(.+)\.json$') as f
    from storage.objects o
    where o.bucket_id = 'teachings'
      and o.name ~ '^mioshiec[1-9]/.+\.json$'
      -- Páginas-índice do volume não produzem tópicos.
      and o.name !~ '^mioshiec[1-9]/index\.html\.json$'
  ),
  tt as (
    select t.vol, t.file,
           max(t.source_updated_at) as db_ts,
           count(*) as topics,
           count(*) filter (
             where t.embedding is null
                or t.embedding_updated_at is null
                or date_trunc('milliseconds', t.embedding_updated_at)
                   < date_trunc('milliseconds', t.source_updated_at)
           ) as stale_embeddings
    from public.teachings_topics t
    where vol_filter is null or t.vol = vol_filter
    group by t.vol, t.file
  ),
  per_file as (
    select o.name, o.v, o.f, o.obj_ts,
           greatest(s.source_updated_at, tt.db_ts) as synced_ts,
           coalesce(tt.topics, 0) as topics,
           coalesce(tt.stale_embeddings, 0) as stale_embeddings,
           s.dispatched_at
    from objs o
    left join tt on tt.vol = o.v and tt.file = o.f
    left join public.teachings_files_sync s on s.vol = o.v and s.file = o.f
    where vol_filter is null or o.v = vol_filter
  )
  select p.name, p.v, p.f, p.obj_ts, p.synced_ts,
         date_trunc('milliseconds', p.obj_ts) > coalesce(p.synced_ts, '-infinity'::timestamptz),
         p.stale_embeddings,
         p.topics,
         p.dispatched_at,
         (p.dispatched_at is null or p.dispatched_at < now() - cooldown)
           and p.obj_ts < now() - cooldown
  from per_file p
  where date_trunc('milliseconds', p.obj_ts) > coalesce(p.synced_ts, '-infinity'::timestamptz)
     or p.stale_embeddings > 0;
$$;

revoke all on function private.teachings_topics_pending(text, interval) from public;
revoke all on function private.teachings_topics_pending(text, interval) from anon;
revoke all on function private.teachings_topics_pending(text, interval) from authenticated;


-- ------------------------------------------------------------
-- 3) Reconcile com limite
-- ------------------------------------------------------------
-- A assinatura muda (ganha max_files e cooldown): sem o drop, a versão de
-- 1 argumento continuaria existindo e `reconcile_teachings_topics()` ficaria
-- ambígua ("function is not unique"), quebrando o cron.
drop function if exists public.reconcile_teachings_topics(text);

create or replace function public.reconcile_teachings_topics(
  vol_filter text default null,
  max_files integer default 6,
  cooldown interval default interval '10 minutes'
)
returns table(action text, vol text, file text, info text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  rec record;
  fn_url constant text := 'https://succhmnbajvbpmoqrktq.supabase.co/functions/v1/sync-teaching-topic';
  secret text;
  req_id bigint;
  v_max int := greatest(coalesce(max_files, 6), 0);
  v_total bigint := 0;
  v_ready bigint := 0;
  v_sent int := 0;
begin
  secret := private._sync_webhook_secret();
  if secret is null or length(secret) < 8 then
    raise exception 'sync_webhook_secret não configurado em private.app_secrets';
  end if;

  -- ── 1) Pendentes → sync-teaching-topic, no máximo v_max por execução ──
  -- Os prontos vêm primeiro, em ordem aleatória. O limit mínimo de 1 deixa
  -- max_files = 0 funcionar como dry-run (só a linha de resumo).
  for rec in
    select p.*,
           count(*) over () as n_total,
           count(*) filter (where p.ready) over () as n_ready
    from private.teachings_topics_pending(vol_filter, cooldown) p
    order by p.ready desc, random()
    limit greatest(v_max, 1)
  loop
    v_total := rec.n_total;
    v_ready := rec.n_ready;
    exit when v_sent >= v_max or not rec.ready;

    select net.http_post(
      url := fn_url,
      body := jsonb_build_object(
        'type', 'UPDATE',
        'schema', 'storage',
        'table', 'objects',
        'record', jsonb_build_object(
          'bucket_id', 'teachings',
          'name', rec.name,
          'updated_at', rec.obj_ts
        ),
        'old_record', null
      ),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || secret
      ),
      -- Arquivo grande com tudo mudado (ex.: mioshiec2/IDS5.html, 199
      -- tópicos) leva dezenas de segundos entre Voyage e upsert.
      timeout_milliseconds := 150000
    ) into req_id;

    insert into public.teachings_files_sync as s (vol, file, dispatched_at)
    values (rec.vol, rec.file, now())
    on conflict on constraint teachings_files_sync_pkey
    do update set dispatched_at = excluded.dispatched_at;

    v_sent := v_sent + 1;
    action := 'resync';
    vol := rec.vol;
    file := rec.file;
    info := 'motivo=' || case when rec.storage_newer then 'storage' else 'embedding' end
         || ' storage_ts=' || rec.obj_ts
         || ' banco_ts=' || coalesce(rec.synced_ts::text, '-')
         || ' embeddings_velhos=' || rec.stale_embeddings || '/' || rec.topics
         || ' req=' || req_id;
    return next;
  end loop;

  if v_total > 0 then
    action := 'pending';
    vol := null;
    file := null;
    info := 'pendentes=' || v_total || ' prontos=' || v_ready || ' disparados=' || v_sent;
    return next;
  end if;

  -- ── 2) DB > Storage: linhas órfãs (objeto sumiu do Storage) ───────────
  for rec in
    select t.vol as v, t.file as f
    from public.teachings_topics t
    where (vol_filter is null or t.vol = vol_filter)
    group by t.vol, t.file
    having not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'teachings'
        and o.name = t.vol || '/' || t.file || '.json'
    )
  loop
    delete from public.teachings_topics t
    where t.vol = rec.v and t.file = rec.f;

    action := 'delete_orphan';
    vol := rec.v;
    file := rec.f;
    info := 'no storage object';
    return next;
  end loop;

  delete from public.teachings_files_sync s
  where (vol_filter is null or s.vol = vol_filter)
    and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'teachings'
        and o.name = s.vol || '/' || s.file || '.json'
    );

  return;
end;
$$;

revoke all on function public.reconcile_teachings_topics(text, integer, interval) from public;
revoke all on function public.reconcile_teachings_topics(text, integer, interval) from anon;
revoke all on function public.reconcile_teachings_topics(text, integer, interval) from authenticated;
grant execute on function public.reconcile_teachings_topics(text, integer, interval) to service_role;


-- ------------------------------------------------------------
-- 4) Agendamento: a cada 2 minutos, 6 arquivos por vez
-- ------------------------------------------------------------
-- Para mudar o ritmo depois, sem reaplicar esta migration:
--   select cron.alter_job(
--     job_id   := (select jobid from cron.job where jobname = 'reconcile-teachings-topics'),
--     schedule := '* * * * *');                                   -- a cada minuto
--   select cron.alter_job(
--     job_id  := (select jobid from cron.job where jobname = 'reconcile-teachings-topics'),
--     command := $c$ select public.reconcile_teachings_topics(null, 10); $c$);  -- 10 por vez
-- Medido em 02/12/2026 (com a função antiga, que regravava tudo): 6/min ok,
-- 40 em paralelo não. Não passe de ~10 por execução.
do $$
begin
  -- Job temporário do incidente de 02/12/2026, substituído por este reconcile.
  if exists (select 1 from cron.job where jobname = 'resync-backlog-temp') then
    perform cron.unschedule('resync-backlog-temp');
  end if;
  if exists (select 1 from cron.job where jobname = 'reconcile-teachings-topics') then
    perform cron.unschedule('reconcile-teachings-topics');
  end if;
end $$;

select cron.schedule(
  'reconcile-teachings-topics',
  '*/2 * * * *',
  $$ select public.reconcile_teachings_topics(); $$
);


-- ------------------------------------------------------------
-- Conferência
-- ------------------------------------------------------------
-- select jobid, jobname, schedule, active from cron.job;
--   → reconcile-teachings-topics, */2 * * * *, active = true; sem resync-backlog-temp
-- select * from public.reconcile_teachings_topics(null, 0);
--   → dry-run: só a linha 'pending' (ou nada, se estiver tudo em dia)
-- ============================================================
