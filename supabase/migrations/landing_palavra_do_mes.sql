-- ============================================================
-- Landing CMU — palavra do mês
-- ------------------------------------------------------------
-- A landing mostra uma palavra japonesa escolhida no admin, que fica no ar até o
-- mês em que entra a próxima. O texto de cada palavra fica em
-- js/palavras-data.js, no repo da landing.
--
-- Rodar 1x no Supabase (SQL Editor). Idempotente; não apaga nada.
-- Depende de: landing_config.sql e site_events.sql.
-- ============================================================

-- 1. Palavras escolhidas, pelo mês em que entram (aba "Palavra do mês"):
--      { "2027-01": "sunao" }
--    Começa com a de janeiro de 2027. Está no default, e não num update, para
--    rodar de novo sem desfazer o que foi escolhido depois. Leitura pública e
--    escrita só de admin: as políticas de landing_config já valem para a coluna.
alter table public.landing_config
  add column if not exists palavras_mes jsonb not null default '{"2027-01": "sunao"}'::jsonb;

-- 2. Cliques no "Leia mais". A landing grava cada um em site_events:
--      site 'landing', event_type 'cta', props.label = 'leia-mais 2027-01 sunao'
--    A limpeza diária apaga eventos com mais de 90 dias e guarda só o total por
--    dia, sem o label: os cliques de janeiro sumiriam em abril. Esta é a mesma
--    função de site_events.sql, que agora deixa esses cliques na tabela.
--    "is not true" e não "not like": evento sem label (null) continua sendo limpo.
create or replace function public.site_events_retention()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  _cutoff timestamptz := now() - interval '90 days';
begin
  insert into site_events_daily (site, event_type, day, events, uniques, sessions)
  select site,
         event_type,
         (created_at at time zone 'UTC')::date as day,
         count(*),
         count(distinct anon_id),
         count(distinct session_id)
  from site_events
  where created_at < _cutoff
    and (site = 'landing' and event_type = 'cta' and props->>'label' like 'leia-mais %') is not true
  group by 1, 2, 3
  on conflict (site, event_type, day) do update set
    events   = excluded.events,
    uniques  = excluded.uniques,
    sessions = excluded.sessions;

  delete from site_events
  where created_at < _cutoff
    and (site = 'landing' and event_type = 'cta' and props->>'label' like 'leia-mais %') is not true;
end;
$$;
