-- ============================================================
-- claude_reviews — releituras de Ensinamentos feitas pelo Claude
-- ============================================================
-- Cada leitura custa crédito da API, então o resultado fica guardado: quem
-- reabrir o Ensinamento vê as sugestões sem pagar de novo, com o que já foi
-- aceito ou descartado. A Edge Function claude-review grava (service role);
-- a tela do admin (js/admin/tabs/claude-review.js) atualiza `items`.
-- Só administradores leem. Nada daqui aparece no site.
--
-- Pré-requisito: public.is_admin(). Idempotente.
-- ============================================================

create table if not exists public.claude_reviews (
  id          uuid primary key default gen_random_uuid(),
  vol         text not null,
  file        text not null,                 -- com .html, sem .json
  topic_idx   int  not null,
  summary     text not null default '',
  items       jsonb not null default '[]',   -- [{ tipo, ja, pt, ..., estado }]
  model       text not null default '',
  usage       jsonb,
  cost_usd    numeric(10, 4),
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

create index if not exists idx_claude_reviews_topic
  on public.claude_reviews (vol, file, topic_idx, created_at desc);

alter table public.claude_reviews enable row level security;
revoke all on public.claude_reviews from anon;
grant select, update, delete on public.claude_reviews to authenticated;
grant all on public.claude_reviews to service_role;

drop policy if exists "cr_admin_all" on public.claude_reviews;
create policy "cr_admin_all"
  on public.claude_reviews for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

notify pgrst, 'reload schema';
