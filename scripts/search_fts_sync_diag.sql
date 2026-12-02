-- ============================================================
-- Diagnóstico e re-sync de teachings_topics ← Storage
-- ============================================================
-- Rodar no SQL Editor do Supabase (papel postgres), bloco a bloco.
-- Os blocos 1–6 só leem. O 7 dispara a sync de UM arquivo. O 8 dispara
-- a sync de tudo que estiver defasado, e cada arquivo também é
-- re-embeddado pela Voyage (custo: ver bloco 6).
--
-- Contexto (incidente 13/05 → 02/12/2026): a função sync-teaching-topic
-- foi redeployada com verify_jwt = true. O webhook e o reconcile mandam
-- `Bearer <SYNC_WEBHOOK_SECRET>` (não é JWT), então o gateway recusava
-- tudo com 401 UNAUTHORIZED_INVALID_JWT_FORMAT antes de rodar o código.
-- Checagem rápida, de fora, sem segredo nenhum:
--
--   curl -s -X POST https://succhmnbajvbpmoqrktq.supabase.co/functions/v1/sync-teaching-topic \
--        -H "Authorization: Bearer x" -d '{}'
--   → "Unauthorized"                              ok: a função rodou e recusou o segredo
--   → {"code":"UNAUTHORIZED_INVALID_JWT_FORMAT"}  quebrado: o gateway barrou (verify_jwt ligado)
--
-- ⚠️ `teachings_topics.updated_at` NÃO serve pra ver se a sync rodou: ele só
-- tem `default now()` e o upsert do webhook não o toca. Use
-- `source_updated_at` (updated_at do objeto no Storage) e
-- `embedding_updated_at` (quando o embedding foi refeito).
-- ============================================================


-- ── 1) O trigger do Database Webhook existe e está ativo em storage.objects? ──
-- tgenabled: 'O' = ativo, 'D' = desabilitado.
select tgname, tgenabled, pg_get_triggerdef(t.oid) as def
from pg_trigger t
where tgrelid = 'storage.objects'::regclass
  and not tgisinternal;


-- ── 2) Últimas respostas HTTP do pg_net (webhook + reconcile) ───────────────
-- O pg_net guarda só ~6h. 401 + UNAUTHORIZED_INVALID_JWT_FORMAT = gateway
-- barrando; 401 "Unauthorized" = segredo errado; 500 = erro dentro da função.
select id, status_code, left(content, 160) as body, error_msg, timed_out, created
from net._http_response
order by created desc
limit 30;


-- ── 3) O cron de reconcile está agendado, e o que aconteceu nas últimas noites? ──
select jobid, jobname, schedule, active
from cron.job
where jobname = 'reconcile-teachings-topics';

select d.status, left(d.return_message, 160) as msg, d.start_time
from cron.job_run_details d
join cron.job j using (jobid)
where j.jobname = 'reconcile-teachings-topics'
order by d.start_time desc
limit 10;


-- ── 4) O segredo do reconcile está configurado? (não mostra o valor) ─────────
select key, length(value) as len, updated_at
from private.app_secrets
where key = 'sync_webhook_secret';


-- ── 5) Dry-run do reconcile: arquivos com Storage mais novo que o banco ─────
-- Mesmo critério de reconcile_teachings_topics(), sem disparar nada.
with objs as (
  select o.name, o.updated_at as obj_ts,
         regexp_replace(o.name, '^(mioshiec[1-9])/.+$', '\1') as v,
         regexp_replace(o.name, '^mioshiec[1-9]/(.+)\.json$', '\1') as f
  from storage.objects o
  where o.bucket_id = 'teachings'
    and o.name ~ '^mioshiec[1-9]/.+\.json$'
    and o.name !~ '^mioshiec[1-9]/index\.html\.json$'
),
stale as (
  select o.v, o.f, o.obj_ts,
         max(t.source_updated_at) as db_ts,
         count(t.topic_idx) as db_rows
  from objs o
  left join public.teachings_topics t on t.vol = o.v and t.file = o.f
  group by o.v, o.f, o.obj_ts
  having date_trunc('milliseconds', o.obj_ts) > coalesce(max(t.source_updated_at), 'epoch'::timestamptz)
)
select v as vol, f as file, obj_ts::date as storage_dia, db_ts::date as banco_dia, db_rows
from stale
order by obj_ts desc;


-- ── 6) Estimativa de custo de re-embedding dos arquivos defasados ───────────
-- A função re-embedda TODOS os topics de cada arquivo sincronizado, com
-- entrada = título/nav/seção/conteúdo PT+JA cortada em 6000 chars.
-- Tokens ≈ chars / 2 (conservador pra mistura PT+JA). voyage-3: US$ 0,06 / 1M
-- tokens (valor do runbook, mai/2026). Usa o conteúdo ANTIGO do banco como
-- tamanho aproximado. Arquivos sem nenhuma linha no banco não entram na conta.
with objs as (
  select o.updated_at as obj_ts,
         regexp_replace(o.name, '^(mioshiec[1-9])/.+$', '\1') as v,
         regexp_replace(o.name, '^mioshiec[1-9]/(.+)\.json$', '\1') as f
  from storage.objects o
  where o.bucket_id = 'teachings'
    and o.name ~ '^mioshiec[1-9]/.+\.json$'
    and o.name !~ '^mioshiec[1-9]/index\.html\.json$'
),
stale as (
  select o.v, o.f
  from objs o
  left join public.teachings_topics t on t.vol = o.v and t.file = o.f
  group by o.v, o.f, o.obj_ts
  having date_trunc('milliseconds', o.obj_ts) > coalesce(max(t.source_updated_at), 'epoch'::timestamptz)
)
select count(distinct (t.vol, t.file)) as arquivos,
       count(*) as topics,
       sum(least(6000, length(concat_ws(E'\n\n',
             t.title_pt, t.nav_title_pt, t.section_pt, t.content_pt,
             t.title_ja, t.nav_title_ja, t.section_ja, t.content_ja)))) as chars,
       round(sum(least(6000, length(concat_ws(E'\n\n',
             t.title_pt, t.nav_title_pt, t.section_pt, t.content_pt,
             t.title_ja, t.nav_title_ja, t.section_ja, t.content_ja)))) / 2.0 / 1e6 * 0.06, 4) as usd_estimado
from public.teachings_topics t
join stale s on s.v = t.vol and s.f = t.file;


-- ── 7) Re-sync de UM arquivo (teste do conserto) ────────────────────────────
-- Troque o nome do objeto. Devolve o id da requisição do pg_net.
select net.http_post(
  url := 'https://succhmnbajvbpmoqrktq.supabase.co/functions/v1/sync-teaching-topic',
  body := jsonb_build_object(
    'type', 'UPDATE', 'schema', 'storage', 'table', 'objects',
    'record', (select jsonb_build_object('bucket_id', bucket_id, 'name', name, 'updated_at', updated_at)
               from storage.objects
               where bucket_id = 'teachings' and name = 'mioshiec1/Smizuko2.html.json'),
    'old_record', null),
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || private._sync_webhook_secret()),
  timeout_milliseconds := 30000
) as req_id;

-- Alguns segundos depois: resposta da função (esperado 200 com "embedded": N)…
select status_code, content, error_msg
from net._http_response
order by created desc
limit 3;

-- …e a linha atualizada (source_updated_at = hoje; content_pt com o texto novo).
select topic_idx, source_updated_at, embedding_updated_at, left(content_pt, 300) as inicio
from public.teachings_topics
where vol = 'mioshiec1' and file = 'Smizuko2.html' and topic_idx = 7;


-- ── 8) Re-sync de tudo que está defasado (SÓ depois de aprovar o custo do bloco 6) ──
-- Dispara uma chamada por arquivo defasado. Rode por volume pra não estourar
-- o limite de requisições da Voyage, e confira o bloco 9 entre um e outro.
-- (O cron das 04:00 UTC faz exatamente isto sozinho, para todos os volumes.)
select * from public.reconcile_teachings_topics('mioshiec1');
-- select * from public.reconcile_teachings_topics('mioshiec2');
-- select * from public.reconcile_teachings_topics('mioshiec3');
-- select * from public.reconcile_teachings_topics('mioshiec4');


-- ⚠️ CAPACIDADE (medido em 02/12/2026): o banco é uma instância pequena
-- (max_connections = 60). Cada tópico sincronizado reinsere o vetor no índice
-- HNSW e atualiza os GIN, então gravações em paralelo saturam rápido.
-- 150 chamadas simultâneas → statement timeout em massa e 504; 40 → ~40% de
-- falha (statement timeout no upsert, mesmo em arquivos de 4 tópicos).
-- 6 por minuto → ~95% de sucesso, e quem falha volta pra fila.
-- O bloco 8 (reconcile) dispara TUDO de uma vez: só use com poucos arquivos
-- defasados. Pra atraso grande, use o 8c.

-- ── 8c) Atraso grande: job temporário, 6 arquivos por minuto ────────────────
-- Pega tanto arquivos com Storage mais novo quanto os que sincronizaram o
-- texto mas ficaram com embedding velho. Ordem aleatória, pra um arquivo que
-- falhe sempre não travar a fila. Quando não houver mais pendentes, reativa
-- o reconcile noturno e se remove. Se bater o prazo (ajuste a data) com algo
-- pendente, só se remove e deixa o reconcile pausado. Pause o reconcile antes (8b).
select cron.schedule('resync-backlog-temp', '* * * * *', $job$
do $b$
declare n int;
begin
  if now() > '2026-12-02 12:00:00+00'::timestamptz then
    perform cron.unschedule('resync-backlog-temp');
    return;
  end if;
  with objs as (
    select o.name, o.updated_at as obj_ts,
           regexp_replace(o.name, '^(mioshiec[1-9])/.+$', '\1') as v,
           regexp_replace(o.name, '^mioshiec[1-9]/(.+)\.json$', '\1') as f
    from storage.objects o
    where o.bucket_id = 'teachings'
      and o.name ~ '^mioshiec[1-9]/.+\.json$'
      and o.name !~ '^mioshiec[1-9]/index\.html\.json$'
  ),
  pend as (
    select o.name, o.obj_ts
    from objs o
    left join public.teachings_topics t on t.vol = o.v and t.file = o.f
    group by o.name, o.obj_ts
    having date_trunc('milliseconds', o.obj_ts) > coalesce(max(t.source_updated_at), 'epoch'::timestamptz)
        or bool_or(t.source_updated_at > coalesce(t.embedding_updated_at, 'epoch'::timestamptz))
    order by random()
    limit 6
  )
  select count(net.http_post(
    url := 'https://succhmnbajvbpmoqrktq.supabase.co/functions/v1/sync-teaching-topic',
    body := jsonb_build_object(
      'type', 'UPDATE', 'schema', 'storage', 'table', 'objects',
      'record', jsonb_build_object('bucket_id', 'teachings', 'name', name, 'updated_at', obj_ts),
      'old_record', null),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || private._sync_webhook_secret()),
    timeout_milliseconds := 150000
  )) into n
  from pend;
  if n = 0 then
    -- Terminou: reativa o reconcile noturno e remove este job.
    perform cron.alter_job(
      job_id := (select jobid from cron.job where jobname = 'reconcile-teachings-topics'),
      active := true);
    perform cron.unschedule('resync-backlog-temp');
  end if;
end $b$;
$job$);

-- Acompanhar: execuções do job e respostas.
--   select start_time, status, end_time - start_time from cron.job_run_details
--   where jobid = (select jobid from cron.job where jobname = 'resync-backlog-temp')
--   order by start_time desc limit 5;
-- Parar antes da hora:  select cron.unschedule('resync-backlog-temp');


-- ── 8b) Alternativa controlada: re-sync em LOTES ────────────────────────────
-- Pausar o cron antes, para ele não disparar tudo de uma vez às 04:00 UTC:
--   select cron.alter_job(job_id := (select jobid from cron.job where jobname = 'reconcile-teachings-topics'), active := false);
-- ⚠️ Lotes de 150 ou 40 sobrecarregam o banco (ver CAPACIDADE acima): use no
-- máximo ~10 por vez, ou prefira o job do 8c.
-- Depois, rodar o bloco abaixo, esperar ~1 min (até as respostas chegarem;
-- antes disso os mesmos arquivos ainda aparecem como defasados), conferir o
-- bloco 9 e repetir até o bloco 5 voltar vazio. No fim, reativar o cron:
--   select cron.alter_job(job_id := (select jobid from cron.job where jobname = 'reconcile-teachings-topics'), active := true);
with objs as (
  select o.name, o.updated_at as obj_ts,
         regexp_replace(o.name, '^(mioshiec[1-9])/.+$', '\1') as v,
         regexp_replace(o.name, '^mioshiec[1-9]/(.+)\.json$', '\1') as f
  from storage.objects o
  where o.bucket_id = 'teachings'
    and o.name ~ '^mioshiec[1-9]/.+\.json$'
    and o.name !~ '^mioshiec[1-9]/index\.html\.json$'
),
stale as (
  select o.name, o.obj_ts
  from objs o
  left join public.teachings_topics t on t.vol = o.v and t.file = o.f
  group by o.name, o.obj_ts
  having date_trunc('milliseconds', o.obj_ts) > coalesce(max(t.source_updated_at), 'epoch'::timestamptz)
  order by o.obj_ts desc
  limit 10
)
select count(net.http_post(
  url := 'https://succhmnbajvbpmoqrktq.supabase.co/functions/v1/sync-teaching-topic',
  body := jsonb_build_object(
    'type', 'UPDATE', 'schema', 'storage', 'table', 'objects',
    'record', jsonb_build_object('bucket_id', 'teachings', 'name', name, 'updated_at', obj_ts),
    'old_record', null),
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || private._sync_webhook_secret()),
  timeout_milliseconds := 30000
)) as disparados
from stale;


-- ── 9) Conferência pós-sync ─────────────────────────────────────────────────
-- 9a) Respostas: quantas deram 200, e quantas sincronizaram o texto mas
--     falharam no embedding ("embedded": 0 com "rows" > 0).
select status_code,
       count(*) as n,
       count(*) filter (where content ~ '"embedded":0' and content !~ '"rows":0') as embed_falhou
from net._http_response
where created > now() - interval '1 hour'
group by status_code;

-- 9b) Topics com texto novo mas embedding velho (Voyage falhou). Se sobrar
--     algo aqui, rode de novo o bloco 7 pros arquivos listados, ou
--     `node scripts/generate_topic_embeddings.mjs` depois de zerar o embedding deles.
select vol, file, count(*) as topics
from public.teachings_topics
where source_updated_at > coalesce(embedding_updated_at, 'epoch'::timestamptz)
group by vol, file
order by vol, file;
