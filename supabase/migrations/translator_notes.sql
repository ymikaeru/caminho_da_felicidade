-- ============================================================
-- translator_notes — notas do tradutor (N. do T.) no leitor
-- ============================================================
-- Trecho sublinhado no português que abre uma nota: o que o leitor japonês
-- já sabe (costume, termo budista, trocadilho…) e a tradução não alcança.
-- Criadas no admin, em geral a partir de um reporte de tradução.
--
-- Âncora: a nota NÃO guarda posição numérica. Guarda o trecho e um pouco do
-- texto em volta (antes/depois), e o leitor procura por eles. Assim uma
-- correção em outro ponto do Ensinamento não desloca a nota. Se o próprio
-- trecho mudar, a nota deixa de aparecer (nunca aparece no lugar errado) e
-- o admin avisa.
--
-- Pré-requisito: public.is_admin() (restore_admin_and_rls.sql).
-- Idempotente.
-- ============================================================

create table if not exists public.translator_notes (
  id          uuid primary key default gen_random_uuid(),
  vol         text not null,
  file        text not null,                 -- sempre com .html, sem .json
  topic_idx   int  not null default 0,       -- posição em themes[].topics achatado
  anchor_text   text not null check (length(btrim(anchor_text)) between 1 and 600),
  anchor_before text not null default '',
  anchor_after  text not null default '',
  term        text not null default '',      -- termo japonês (浪人)
  reading     text not null default '',      -- leitura (rōnin)
  short_text  text not null check (length(btrim(short_text)) between 1 and 1000),
  more_text   text not null default '',      -- "Ler mais"
  status      text not null default 'draft' check (status in ('draft', 'published', 'removed')),
  group_id    uuid not null default gen_random_uuid(),  -- a mesma nota em vários Ensinamentos: editar o texto muda em todos
  report_id   uuid,                          -- reporte que deu origem (sem FK: o histórico de reportes pode ser limpo)
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_translator_notes_page
  on public.translator_notes (vol, file);
create index if not exists idx_translator_notes_group
  on public.translator_notes (group_id);

create or replace function public.translator_notes_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists translator_notes_updated_at on public.translator_notes;
create trigger translator_notes_updated_at
  before update on public.translator_notes
  for each row execute function public.translator_notes_touch_updated_at();

-- ------------------------------------------------------------
-- Acesso: quem está logado lê as publicadas; só admin vê rascunhos e escreve.
-- ------------------------------------------------------------
alter table public.translator_notes enable row level security;

revoke all on public.translator_notes from anon;
grant select, insert, update, delete on public.translator_notes to authenticated;

drop policy if exists "tn_read_published" on public.translator_notes;
create policy "tn_read_published"
  on public.translator_notes for select to authenticated
  using (status = 'published');

drop policy if exists "tn_admin_all" on public.translator_notes;
create policy "tn_admin_all"
  on public.translator_notes for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ------------------------------------------------------------
-- translation_reports.kind — o leitor escolhe, na janela de reporte:
--   'error'   → parece erro de tradução (padrão, e todos os reportes antigos)
--   'context' → gostaria de entender melhor o trecho (candidato a nota)
-- ------------------------------------------------------------
alter table public.translation_reports
  add column if not exists kind text not null default 'error';

alter table public.translation_reports
  drop constraint if exists translation_reports_kind_check;
alter table public.translation_reports
  add constraint translation_reports_kind_check check (kind in ('error', 'context'));

-- A API do Supabase só enxerga a coluna nova depois de recarregar o esquema.
notify pgrst, 'reload schema';
