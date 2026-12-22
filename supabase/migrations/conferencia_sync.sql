-- ============================================================
-- conferencia_sync — anotações da "conferência da tradução" do Mioshie Zenshu
-- STATUS: APLICADO em produção em 22/12/2026 (colado no SQL Editor).
-- Projeto Supabase: succhmnbajvbpmoqrktq
-- ============================================================
-- A conferência da tradução é uma ferramenta interna de OUTRO site (o Mioshie
-- Zenshu, repositório privado): o original japonês ao lado do português, com
-- sugestões de tradução, notas, dúvidas e perguntas. Duas pessoas conferem ao
-- mesmo tempo, cada uma no seu computador, e precisam ver na hora o que a
-- outra aprovou, recusou ou perguntou. Este arquivo cria o lugar onde essas
-- anotações ficam. Os textos dos ensinamentos NÃO vêm para cá.
--
-- O QUE CRIA (tudo novo, prefixo conf_; nenhuma tabela existente muda):
--   conf_membros     quem entra na conferência e o nome que aparece na tela
--   conf_anotacoes   uma linha por anotação (conteúdo em jsonb + situação)
--   conf_perguntas   uma linha por pergunta, com a resposta
--   conf_obras       o que é da obra inteira (ex.: notas de lição)
--   conf_e_membro(), conf_e_escritor()   quem chama está na lista?
--   gatilhos que carimbam quem mudou e quando (a página não escolhe)
--   as duas tabelas de trabalho entram na publicação do Realtime
--
-- ACESSO: só quem está em conf_membros lê e grava. Não usa is_admin() nem
-- user_profiles: ser administrador do Caminho não dá acesso, e ser membro
-- daqui não dá nada no Caminho. Ninguém apaga linha pela API: anotação
-- retirada fica com removida = true (assim a cópia antiga de um navegador
-- não a traz de volta). A lista de membros só muda pelo SQL Editor.
--
-- PAPÉIS (conf_membros.papel):
--   corretor   aprova, recusa, pergunta, anota
--   escritor   conta do programa que escreve as notas e leva as aprovadas ao
--              texto: além do que o corretor faz, marca "aplicada", grava
--              conf_obras e pode informar autoria e datas ao carregar o que
--              já existia
--
-- COMO APLICAR: cole TODO este arquivo no SQL Editor e execute. Transacional
-- e idempotente (pode rodar de novo). Depois, inclua os membros (fim do
-- arquivo). Os e-mails NÃO entram neste repositório, que é público.
--
-- ROLLBACK (apaga as anotações guardadas aqui):
--     drop table if exists public.conf_perguntas, public.conf_anotacoes,
--                          public.conf_obras, public.conf_membros cascade;
--     drop function if exists public.conf_e_membro(), public.conf_e_escritor(),
--                             public.conf_anotacoes_carimbo(), public.conf_perguntas_carimbo(),
--                             public.conf_obras_carimbo();
-- ============================================================
BEGIN;

-- ------------------------------------------------------------
-- 1. Membros
-- ------------------------------------------------------------
create table if not exists public.conf_membros (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  nome       text not null check (length(btrim(nome)) between 1 and 60),
  papel      text not null default 'corretor' check (papel in ('corretor', 'escritor')),
  criado_em  timestamptz not null default now()
);

-- SECURITY DEFINER: as regras de acesso das outras tabelas consultam a lista
-- sem depender da regra de acesso da própria lista.
create or replace function public.conf_e_membro()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.conf_membros m where m.user_id = (select auth.uid()));
$$;

create or replace function public.conf_e_escritor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.conf_membros m
                 where m.user_id = (select auth.uid()) and m.papel = 'escritor');
$$;

revoke all on function public.conf_e_membro()   from public, anon;
revoke all on function public.conf_e_escritor() from public, anon;
grant execute on function public.conf_e_membro()   to authenticated, service_role;
grant execute on function public.conf_e_escritor() to authenticated, service_role;

-- ------------------------------------------------------------
-- 2. Anotações
--    `dados` é a anotação como a página a conhece (tipo, capitulo, trecho,
--    proposta, nota...), sem id, situação nem perguntas. A situação fica em
--    coluna própria de propósito: quem aprova grava só `status`, quem
--    reescreve a nota grava só `dados`, e um não desfaz o outro.
-- ------------------------------------------------------------
create table if not exists public.conf_anotacoes (
  obra           text not null check (obra ~ '^[a-z0-9_-]{1,40}$'),
  id             text not null check (length(id) between 1 and 120),
  dados          jsonb not null default '{}'
                 check (jsonb_typeof(dados) = 'object' and octet_length(dados::text) <= 60000),
  status         text not null default 'pendente'
                 check (status in ('pendente', 'aprovada', 'recusada', 'aplicada')),
  removida       boolean not null default false,
  ordem          integer,   -- posição no arquivo de anotações da obra; a tela mostra nessa ordem (sem ordem: no fim, pela criação)
  criado_por     uuid references auth.users(id) on delete set null,
  criado_em      timestamptz not null default now(),
  atualizado_por uuid references auth.users(id) on delete set null,   -- null = gravado pelo sistema
  atualizado_em  timestamptz not null default now(),
  status_por     uuid references auth.users(id) on delete set null,
  status_em      timestamptz,
  primary key (obra, id)
);

-- Se o arquivo já rodou antes de a coluna existir:
alter table public.conf_anotacoes add column if not exists ordem integer;

-- A página pede "o que mudou nesta obra desde a minha última leitura".
create index if not exists idx_conf_anotacoes_mudou
  on public.conf_anotacoes (obra, atualizado_em);

-- ------------------------------------------------------------
-- 3. Perguntas
--    propria = true: a pergunta é a própria anotação (comentário feito sobre
--    um trecho, com pergunta: true); aí id = anotacao_id e a linha guarda a
--    resposta. As outras são perguntas feitas dentro de uma nota.
-- ------------------------------------------------------------
create table if not exists public.conf_perguntas (
  obra           text not null,
  id             text not null check (length(id) between 1 and 120),
  anotacao_id    text not null,
  propria        boolean not null default false,
  texto          text not null check (length(btrim(texto)) between 1 and 4000),
  autor          uuid references auth.users(id) on delete set null,
  criado_em      timestamptz not null default now(),
  resposta       text check (resposta is null or length(resposta) between 1 and 20000),
  auto           boolean not null default false,   -- resposta automática, ainda não conferida à mão
  modelo         text,
  respondido_por uuid references auth.users(id) on delete set null,   -- null = sistema
  respondido_em  timestamptz,
  removida       boolean not null default false,
  atualizado_em  timestamptz not null default now(),
  primary key (obra, id),
  foreign key (obra, anotacao_id) references public.conf_anotacoes (obra, id) on delete cascade,
  check (not propria or id = anotacao_id)
);

create index if not exists idx_conf_perguntas_mudou
  on public.conf_perguntas (obra, atualizado_em);
create index if not exists idx_conf_perguntas_anotacao
  on public.conf_perguntas (obra, anotacao_id);

-- ------------------------------------------------------------
-- 4. O que é da obra inteira (resumos, conferidos). A página só lê.
-- ------------------------------------------------------------
create table if not exists public.conf_obras (
  obra           text primary key check (obra ~ '^[a-z0-9_-]{1,40}$'),
  dados          jsonb not null default '{}' check (jsonb_typeof(dados) = 'object'),
  atualizado_por uuid references auth.users(id) on delete set null,
  atualizado_em  timestamptz not null default now()
);

-- ------------------------------------------------------------
-- 5. Carimbos: quem e quando são preenchidos aqui, nunca pela página.
--    "Confiável" = o sistema (service_role ou SQL Editor, sem auth.uid())
--    ou um membro escritor: pode informar autoria e datas (primeira carga
--    do que já existia) e marcar "aplicada".
--    atualizado_em é SEMPRE a hora do banco: é por ele que a página pede
--    só o que mudou.
-- ------------------------------------------------------------
create or replace function public.conf_anotacoes_carimbo()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  u uuid := auth.uid();
  confiavel boolean := u is null or public.conf_e_escritor();
begin
  if tg_op = 'INSERT' then
    if not confiavel then
      if new.status = 'aplicada' then
        raise exception 'conferencia: só o programa marca uma anotação como aplicada' using errcode = '42501';
      end if;
      new.criado_por := u;
      new.criado_em  := now();
      new.status_por := case when new.status <> 'pendente' then u end;
      new.status_em  := case when new.status <> 'pendente' then now() end;
    else
      new.criado_por := coalesce(new.criado_por, u);
      if new.status <> 'pendente' and new.status_em is null then new.status_em := now(); end if;
    end if;
  else
    if new.obra <> old.obra or new.id <> old.id then
      raise exception 'conferencia: obra e id de uma anotação não mudam' using errcode = '42501';
    end if;
    if not confiavel then
      new.criado_por := old.criado_por;
      new.criado_em  := old.criado_em;
    end if;
    if new.status is distinct from old.status then
      if not confiavel then
        if 'aplicada' in (new.status, old.status) then
          raise exception 'conferencia: só o programa marca ou desmarca uma anotação aplicada' using errcode = '42501';
        end if;
        new.status_por := u;
        new.status_em  := now();
      else
        -- vale o que o programa informou; sem informar, quem grava e agora
        if new.status_por is not distinct from old.status_por then new.status_por := u; end if;
        if new.status_em  is not distinct from old.status_em  then new.status_em  := now(); end if;
      end if;
    elsif not confiavel then
      new.status_por := old.status_por;
      new.status_em  := old.status_em;
    end if;
  end if;
  new.atualizado_por := u;
  new.atualizado_em  := now();
  return new;
end;
$$;

create or replace function public.conf_perguntas_carimbo()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  u uuid := auth.uid();
  confiavel boolean := u is null or public.conf_e_escritor();
begin
  if tg_op = 'INSERT' then
    if not confiavel then
      new.autor     := u;
      new.criado_em := now();
      -- quem pergunta não grava a resposta na mesma linha
      new.resposta := null; new.auto := false; new.modelo := null;
      new.respondido_por := null; new.respondido_em := null;
    elsif new.resposta is not null then
      new.respondido_por := coalesce(new.respondido_por, u);
      new.respondido_em  := coalesce(new.respondido_em, now());
    end if;
  else
    if new.obra <> old.obra or new.id <> old.id or new.anotacao_id <> old.anotacao_id
       or new.propria <> old.propria then
      raise exception 'conferencia: uma pergunta não muda de lugar' using errcode = '42501';
    end if;
    if not confiavel then
      new.autor     := old.autor;
      new.criado_em := old.criado_em;
      if new.texto is distinct from old.texto and old.autor is distinct from u then
        raise exception 'conferencia: só quem perguntou muda o texto da pergunta' using errcode = '42501';
      end if;
      if new.resposta is distinct from old.resposta then
        -- resposta escrita ou corrigida à mão por um corretor: deixa de ser automática
        new.auto := false; new.modelo := null;
        new.respondido_por := case when new.resposta is not null then u end;
        new.respondido_em  := case when new.resposta is not null then now() end;
      else
        new.auto := old.auto; new.modelo := old.modelo;
        new.respondido_por := old.respondido_por; new.respondido_em := old.respondido_em;
      end if;
    elsif new.resposta is distinct from old.resposta then
      if new.resposta is null then
        new.respondido_por := null; new.respondido_em := null;
      else
        if new.respondido_por is not distinct from old.respondido_por then new.respondido_por := u; end if;
        if new.respondido_em  is not distinct from old.respondido_em  then new.respondido_em  := now(); end if;
      end if;
    end if;
  end if;
  new.atualizado_em := now();
  return new;
end;
$$;

create or replace function public.conf_obras_carimbo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.obra <> old.obra then
    raise exception 'conferencia: o nome da obra não muda' using errcode = '42501';
  end if;
  new.atualizado_por := auth.uid();
  new.atualizado_em  := now();
  return new;
end;
$$;

-- Funções de gatilho não são para chamar pela API.
revoke all on function public.conf_anotacoes_carimbo() from public, anon, authenticated;
revoke all on function public.conf_perguntas_carimbo() from public, anon, authenticated;
revoke all on function public.conf_obras_carimbo()     from public, anon, authenticated;

drop trigger if exists conf_anotacoes_carimbo on public.conf_anotacoes;
create trigger conf_anotacoes_carimbo
  before insert or update on public.conf_anotacoes
  for each row execute function public.conf_anotacoes_carimbo();

drop trigger if exists conf_perguntas_carimbo on public.conf_perguntas;
create trigger conf_perguntas_carimbo
  before insert or update on public.conf_perguntas
  for each row execute function public.conf_perguntas_carimbo();

drop trigger if exists conf_obras_carimbo on public.conf_obras;
create trigger conf_obras_carimbo
  before insert or update on public.conf_obras
  for each row execute function public.conf_obras_carimbo();

-- ------------------------------------------------------------
-- 6. Regras de acesso
--    O Supabase dá tudo a anon e authenticated em tabela nova de `public`;
--    por isso primeiro se tira tudo e depois se dá só o necessário.
--    Sem DELETE para ninguém pela API.
-- ------------------------------------------------------------
alter table public.conf_membros   enable row level security;
alter table public.conf_anotacoes enable row level security;
alter table public.conf_perguntas enable row level security;
alter table public.conf_obras     enable row level security;

revoke all on public.conf_membros, public.conf_anotacoes, public.conf_perguntas, public.conf_obras
  from public, anon, authenticated;

grant select                 on public.conf_membros   to authenticated;
grant select, insert, update on public.conf_anotacoes to authenticated;
grant select, insert, update on public.conf_perguntas to authenticated;
grant select, insert, update on public.conf_obras     to authenticated;
grant all on public.conf_membros, public.conf_anotacoes, public.conf_perguntas, public.conf_obras
  to service_role;

-- Membros: quem é membro vê a lista (para mostrar o nome de quem fez). Ninguém a muda pela API.
drop policy if exists "conf_membros_le" on public.conf_membros;
create policy "conf_membros_le"
  on public.conf_membros for select to authenticated
  using ((select public.conf_e_membro()));

drop policy if exists "conf_anotacoes_le" on public.conf_anotacoes;
create policy "conf_anotacoes_le"
  on public.conf_anotacoes for select to authenticated
  using ((select public.conf_e_membro()));

drop policy if exists "conf_anotacoes_cria" on public.conf_anotacoes;
create policy "conf_anotacoes_cria"
  on public.conf_anotacoes for insert to authenticated
  with check ((select public.conf_e_membro()));

drop policy if exists "conf_anotacoes_muda" on public.conf_anotacoes;
create policy "conf_anotacoes_muda"
  on public.conf_anotacoes for update to authenticated
  using ((select public.conf_e_membro()))
  with check ((select public.conf_e_membro()));

drop policy if exists "conf_perguntas_le" on public.conf_perguntas;
create policy "conf_perguntas_le"
  on public.conf_perguntas for select to authenticated
  using ((select public.conf_e_membro()));

drop policy if exists "conf_perguntas_cria" on public.conf_perguntas;
create policy "conf_perguntas_cria"
  on public.conf_perguntas for insert to authenticated
  with check ((select public.conf_e_membro()));

drop policy if exists "conf_perguntas_muda" on public.conf_perguntas;
create policy "conf_perguntas_muda"
  on public.conf_perguntas for update to authenticated
  using ((select public.conf_e_membro()))
  with check ((select public.conf_e_membro()));

drop policy if exists "conf_obras_le" on public.conf_obras;
create policy "conf_obras_le"
  on public.conf_obras for select to authenticated
  using ((select public.conf_e_membro()));

drop policy if exists "conf_obras_cria" on public.conf_obras;
create policy "conf_obras_cria"
  on public.conf_obras for insert to authenticated
  with check ((select public.conf_e_escritor()));

drop policy if exists "conf_obras_muda" on public.conf_obras;
create policy "conf_obras_muda"
  on public.conf_obras for update to authenticated
  using ((select public.conf_e_escritor()))
  with check ((select public.conf_e_escritor()));

-- ------------------------------------------------------------
-- 7. Realtime: a página do outro corretor recebe a mudança sem recarregar.
--    O Realtime só entrega a linha a quem a regra de leitura deixa ler.
-- ------------------------------------------------------------
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['conf_anotacoes', 'conf_perguntas'] loop
      if not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

COMMIT;

notify pgrst, 'reload schema';

-- ============================================================
-- DEPOIS DE APLICAR
-- ============================================================
-- 1. Incluir os membros (troque o e-mail e o nome; rode uma vez por pessoa).
--    Não grave os e-mails neste arquivo.
--
--     insert into public.conf_membros (user_id, nome)
--     select id, 'Nome que aparece na tela' from auth.users where email = 'pessoa@exemplo.org'
--     on conflict (user_id) do update set nome = excluded.nome;
--
--    Conta do programa que escreve as notas (se for usada): o mesmo, com papel:
--
--     insert into public.conf_membros (user_id, nome, papel)
--     select id, 'Claude Code', 'escritor' from auth.users where email = 'conta-do-programa@exemplo.org'
--     on conflict (user_id) do update set nome = excluded.nome, papel = excluded.papel;
--
-- 2. Conferir:
--
--     select c.relname as tabela, c.relrowsecurity as rls,
--            has_table_privilege('anon', c.oid, 'select') as anon_le,
--            has_table_privilege('authenticated', c.oid, 'delete') as autenticado_apaga,
--            (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as regras
--     from pg_class c join pg_namespace n on n.oid = c.relnamespace
--     where n.nspname = 'public' and c.relname like 'conf\_%' and c.relkind = 'r'
--     order by 1;
--     -- esperado, nas quatro: rls = true, anon_le = false, autenticado_apaga = false;
--     -- regras: conf_anotacoes 3, conf_membros 1, conf_obras 3, conf_perguntas 3
--
--     select tablename from pg_publication_tables
--     where pubname = 'supabase_realtime' and tablename like 'conf\_%';
--     -- esperado: conf_anotacoes e conf_perguntas
--
--     select m.nome, m.papel from public.conf_membros m order by 1;
