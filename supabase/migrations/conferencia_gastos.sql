-- ============================================================
-- Gastos da conferência com as APIs de IA (Claude e Gemini)
--
-- Uma linha por chamada: tokens e custo em dólares. Só números: nem a
-- pergunta nem a resposta entram aqui. Pedido do usuário em 26/12/2026
-- ("saber quanto estamos gastando ao fazer cada pergunta").
--
-- Depende de conferencia_sync.sql (conf_e_membro, conf_e_escritor).
-- Pode ser aplicada de novo sem estragar nada.
-- Desfazer: drop table if exists public.conf_gastos;
-- ============================================================
BEGIN;

create table if not exists public.conf_gastos (
  id            bigint generated always as identity primary key,
  obra          text not null check (length(obra) between 1 and 60),
  pergunta_id   text check (length(pergunta_id) <= 120),       -- nulo: não veio de uma pergunta (leitura de um capítulo)
  uso           text not null default 'pergunta' check (uso in ('pergunta', 'leitura')),
  modelo        text not null check (length(modelo) <= 80),
  entrada       integer not null default 0 check (entrada >= 0),
  saida         integer not null default 0 check (saida >= 0), -- inclui o que o modelo pensou
  cache_lido    integer not null default 0 check (cache_lido >= 0),
  cache_gravado integer not null default 0 check (cache_gravado >= 0),
  custo_usd     numeric(12, 6) check (custo_usd >= 0),         -- pelo preço do dia; nulo: preço do modelo desconhecido
  criado_em     timestamptz not null default now()
);
create index if not exists idx_conf_gastos_pergunta on public.conf_gastos (obra, pergunta_id);

alter table public.conf_gastos enable row level security;
revoke all on public.conf_gastos from public, anon, authenticated;
grant select, insert on public.conf_gastos to authenticated;
grant all on public.conf_gastos to service_role;

-- Todo membro vê; pela API só o programa (escritor) acrescenta. Ninguém muda nem apaga.
drop policy if exists "conf_gastos_le" on public.conf_gastos;
create policy "conf_gastos_le"
  on public.conf_gastos for select to authenticated
  using ((select public.conf_e_membro()));
drop policy if exists "conf_gastos_cria" on public.conf_gastos;
create policy "conf_gastos_cria"
  on public.conf_gastos for insert to authenticated
  with check ((select public.conf_e_escritor()));

COMMIT;

notify pgrst, 'reload schema';
