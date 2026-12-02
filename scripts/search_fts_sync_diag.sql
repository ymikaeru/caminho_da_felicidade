-- ============================================================
-- Diagnóstico e re-sync de teachings_topics ← Storage
-- ============================================================
-- Rodar no SQL Editor do Supabase (papel postgres), bloco a bloco.
-- Os blocos 1–6 e 9 só leem. O 7 dispara a sync de UM arquivo. O 8
-- dispara o reconcile (no máximo 6 arquivos por chamada).
--
-- Como a sync funciona (migration teachings_topics_reconcile_throttle.sql):
--   - O Database Webhook de storage.objects chama sync-teaching-topic a
--     cada upload. A função compara o JSON com o que está no banco e só
--     grava / manda à Voyage os tópicos cujo texto mudou ou cujo
--     embedding está velho. Metadados tocados = zero gravações em
--     teachings_topics e zero Voyage; só o estado em teachings_files_sync.
--   - O cron `reconcile-teachings-topics` roda a cada 2 minutos e
--     dispara no máximo 6 arquivos pendentes (Storage mais novo que a
--     última sync, ou algum tópico com embedding nulo/velho), em ordem
--     aleatória, com cooldown de 10 min por arquivo (desde o último
--     disparo e desde o último upload, que o webhook já cobre). Atraso grande
--     (centenas de arquivos) se resolve sozinho, devagar: ~180/hora.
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
-- Colunas de tempo em teachings_topics:
--   source_updated_at    updated_at do objeto no Storage de onde veio o texto/embedding
--                        desta linha (só muda quando a linha é regravada)
--   embedding_updated_at quando o embedding foi feito; NULL = texto novo, embedding velho
--   updated_at           quando o TEXTO mudou pela última vez (só a partir da sync de
--                        12/2026; antes disso o upsert não o tocava)
-- Para saber se um ARQUIVO sincronizou, use teachings_files_sync
-- (source_updated_at / synced_at), não as linhas.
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
-- 200 traz {"rows","inserted","changed","reembed","unchanged","trimmed",
-- "embedded","embed_failed"} e, se a Voyage falhou, "embed_error".
select id, status_code, left(content, 200) as body, error_msg, timed_out, created
from net._http_response
order by created desc
limit 30;


-- ── 3) O cron de reconcile está agendado, e o que aconteceu nas últimas rodadas? ──
-- Esperado: reconcile-teachings-topics, */2 * * * *, active = true.
select jobid, jobname, schedule, active, command
from cron.job;

select d.status, left(d.return_message, 160) as msg, d.start_time, d.end_time - d.start_time as duracao
from cron.job_run_details d
join cron.job j using (jobid)
where j.jobname = 'reconcile-teachings-topics'
order by d.start_time desc
limit 10;


-- ── 4) O segredo do reconcile está configurado? (não mostra o valor) ─────────
select key, length(value) as len, updated_at
from private.app_secrets
where key = 'sync_webhook_secret';


-- ── 5) Fila: arquivos pendentes (mesmo critério do reconcile) ───────────────
-- storage_newer = Storage mais novo que a última sync;
-- stale_embeddings = tópicos com embedding nulo/velho;
-- ready = false → disparado pelo reconcile ou enviado ao Storage há menos
--                 de 10 min (aguardando a sync em andamento).
select count(*) as pendentes,
       count(*) filter (where storage_newer) as storage_mais_novo,
       count(*) filter (where stale_embeddings > 0) as com_embedding_velho,
       count(*) filter (where not ready) as em_cooldown
from private.teachings_topics_pending();

select vol, file, storage_newer, stale_embeddings, topics,
       obj_ts::date as storage_dia, synced_ts::date as sync_dia, dispatched_at
from private.teachings_topics_pending()
order by obj_ts desc;

-- O mesmo resumo pela função do cron, sem disparar nada (max_files = 0):
select * from public.reconcile_teachings_topics(null, 0);


-- ── 6) Teto de custo de re-embedding da fila ────────────────────────────────
-- A função só manda à Voyage os tópicos com texto mudado ou embedding velho.
-- Não dá pra saber pelo banco quais textos mudaram no Storage, então:
--   certos = tópicos com embedding velho (vão pra Voyage com certeza);
--   teto   = todos os tópicos dos arquivos com Storage mais novo, como se
--            todo texto tivesse mudado. Arquivo com só metadados tocados custa 0.
-- Entrada = título/nav/seção/conteúdo PT+JA cortada em 6000 chars.
-- Tokens ≈ chars / 2 (conservador pra mistura PT+JA). voyage-3: US$ 0,06 / 1M
-- tokens (valor do runbook, mai/2026).
with p as (select * from private.teachings_topics_pending()),
t as (
  select t.*,
         least(6000, length(concat_ws(E'\n\n',
           t.title_pt, t.nav_title_pt, t.section_pt, t.content_pt,
           t.title_ja, t.nav_title_ja, t.section_ja, t.content_ja))) as chars,
         (t.embedding is null
          or t.embedding_updated_at is null
          or date_trunc('milliseconds', t.embedding_updated_at)
             < date_trunc('milliseconds', t.source_updated_at)) as stale,
         p.storage_newer
  from public.teachings_topics t
  join p on p.vol = t.vol and p.file = t.file
)
select count(*) filter (where stale) as topics_certos,
       round(coalesce(sum(chars) filter (where stale), 0) / 2.0 / 1e6 * 0.06, 4) as usd_certos,
       count(*) filter (where stale or storage_newer) as topics_teto,
       round(coalesce(sum(chars) filter (where stale or storage_newer), 0) / 2.0 / 1e6 * 0.06, 4) as usd_teto
from t;


-- ── 7) Re-sync de UM arquivo (teste) ────────────────────────────────────────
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
  timeout_milliseconds := 150000
) as req_id;

-- Alguns segundos depois: resposta da função. Arquivo já em dia →
-- "unchanged": N, "embedded": 0 (nada gravado, nada pago).
select status_code, content, error_msg
from net._http_response
order by created desc
limit 3;

-- …e o estado do arquivo (source_updated_at = updated_at do objeto no Storage).
select * from public.teachings_files_sync
where vol = 'mioshiec1' and file = 'Smizuko2.html';


-- ── 8) Reconcile manual ─────────────────────────────────────────────────────
-- Dispara no máximo 6 arquivos (o cron já faz isto a cada 2 min). Útil
-- para não esperar o próximo minuto par, ou para um volume só.
select * from public.reconcile_teachings_topics();
-- select * from public.reconcile_teachings_topics('mioshiec2');
-- Mais rápido: subir o ritmo do cron (ver o fim da migration) em vez de
-- chamar com max_files alto.

-- ⚠️ CAPACIDADE (medido em 02/12/2026, com a função antiga, que regravava
-- e re-embeddava o arquivo inteiro): o banco é uma instância pequena
-- (max_connections = 60). Cada tópico regravado reinsere o vetor no índice
-- HNSW e atualiza os GIN. 150 chamadas simultâneas → statement timeout em
-- massa e 504; 40 → ~40% de falha; 6 por minuto → ~95% de sucesso.
-- A função nova grava bem menos, mas NÃO passe de ~10 arquivos por
-- execução do reconcile, e não dispare a sync em massa de outro jeito.
-- (O job temporário 'resync-backlog-temp' usado em 02/12/2026 foi removido
-- pela migration: o reconcile faz o mesmo trabalho.)


-- ── 9) Conferência pós-sync ─────────────────────────────────────────────────
-- 9a) Respostas da última hora: quantas deram 200, quantas tiveram
--     falha de embedding (texto sincronizou, embedding ficou velho) e
--     quantas não tinham nada a gravar.
select status_code,
       count(*) as n,
       count(*) filter (where content ~ '"embed_failed":[1-9]') as embed_falhou,
       count(*) filter (where content ~ '"inserted":0,"changed":0,"reembed":0,') as nada_mudou
from net._http_response
where created > now() - interval '1 hour'
group by status_code;

-- 9b) Tópicos com embedding nulo/velho (texto novo, embedding velho). O
--     reconcile pega esses arquivos sozinho; se um arquivo ficar aqui por
--     horas, veja embed_error nas respostas (bloco 2) — chave da Voyage
--     vencida é a causa clássica.
select vol, file, count(*) as topics
from public.teachings_topics
where embedding is null
   or embedding_updated_at is null
   or date_trunc('milliseconds', embedding_updated_at) < date_trunc('milliseconds', source_updated_at)
group by vol, file
order by vol, file;

-- 9c) Arquivos que o reconcile disparou e que não terminaram a sync
--     depois disso (falha repetida: 500, timeout). Ver o bloco 2.
select vol, file, dispatched_at, synced_at, source_updated_at
from public.teachings_files_sync
where dispatched_at < now() - interval '15 minutes'
  and (synced_at is null or synced_at < dispatched_at)
order by dispatched_at desc;
