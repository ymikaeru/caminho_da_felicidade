-- ============================================================
-- send-push: só o banco dispara (auditoria de 12/2026)
-- ============================================================
-- A Edge Function send-push aceitava qualquer chamada com a chave anon
-- (que é pública): dava para disparar o "flush" de avisos de fora. O trigger
-- passa a mandar também um segredo, no header x-push-secret, e a função
-- recusa quem não o tiver.
--
-- A ORDEM NÃO QUEBRA NADA: a função só exige o segredo quando a variável
-- PUSH_WEBHOOK_SECRET existe, e o trigger só manda o header quando o segredo
-- está em private.app_secrets.
--
-- PASSO A PASSO
--   1. Gere um segredo (ex.: no terminal, `openssl rand -hex 32`).
--   2. Rode este arquivo no SQL Editor.
--   3. Grave o segredo no banco (SQL Editor; NÃO versionar o valor):
--        insert into private.app_secrets (key, value)
--        values ('push_webhook_secret', '<segredo>')
--        on conflict (key) do update set value = excluded.value, updated_at = now();
--   4. Grave o MESMO segredo na função e publique:
--        supabase secrets set PUSH_WEBHOOK_SECRET=<segredo>
--        supabase functions deploy send-push
--   5. Teste: crie uma recomendação pelo painel e confira que push_notified_at
--      foi preenchido. De fora, um POST só com a chave anon deve dar 401.
--
-- Depende de private.app_secrets (scripts/search_fts_reconcile.sql).
-- ============================================================

create or replace function public.notify_push_on_recommend()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  perform net.http_post(
    url := 'https://succhmnbajvbpmoqrktq.supabase.co/functions/v1/send-push',
    -- jsonb_strip_nulls: sem segredo cadastrado o header simplesmente não vai.
    headers := jsonb_strip_nulls(jsonb_build_object(
      'Content-Type', 'application/json',
      -- chave anon: pública por design (a mesma do site)
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN1Y2NobW5iYWp2YnBtb3Fya3RxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0NjY3MDgsImV4cCI6MjA5MjA0MjcwOH0.humCcLYpnnnapkLtLOeb9ZVo5EZWoWw6ItNo0WVY3DY',
      'x-push-secret', (select value from private.app_secrets where key = 'push_webhook_secret')
    )),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
  return null;
exception when others then
  -- aviso é melhor-esforço: nunca pode derrubar a criação da recomendação
  return null;
end;
$$;
