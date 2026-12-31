-- ============================================================
-- study_messages v2 — responder a uma indicação
-- ============================================================
-- O usuário recebe uma indicação com um texto do Reverendo e agora pode
-- responder dali mesmo. A resposta é uma mensagem comum do canal privado
-- (study_messages), com duas colunas a mais:
--   recommendation_id  a indicação respondida
--   rec_note           o texto da indicação, copiado na hora do envio
-- A cópia existe porque a indicação pode ser apagada pelo admin; a conversa
-- continua legível sem ela.
--
-- O QUE MUDA:
--   send_study_message      ganha p_recommendation_id (opcional). Com ele, o
--                           banco confere que a indicação é de quem envia e
--                           tira dela o Ensinamento/poema e o texto: a página
--                           não escolhe nada disso.
--   get_my_messages         devolve recommendation_id e rec_note
--   admin_get_messages      idem
-- As três são recriadas (drop + create) porque a lista de argumentos ou de
-- colunas mudou. O site antigo continua funcionando: chama send_study_message
-- com os 6 argumentos de sempre e ignora as colunas novas.
--
-- Indicação de áudio não tem vol/file; a mensagem fica com vol = 'audio' e
-- file = o caminho do áudio.
--
-- Pré-requisitos: study_messages.sql, study_recommendations (v17).
-- COMO APLICAR: cole TODO este arquivo no SQL Editor e execute. Transacional
-- e idempotente (pode rodar de novo).
--
-- ROLLBACK: rode study_messages.sql de novo depois de
--     drop function if exists public.send_study_message(text, text, int, text, text, text, uuid);
--     drop function if exists public.get_my_messages();
--     drop function if exists public.admin_get_messages();
--   (as duas colunas podem ficar; nada mais as lê).
-- ============================================================
begin;

alter table public.study_messages
  add column if not exists recommendation_id uuid
    references public.study_recommendations(id) on delete set null,
  add column if not exists rec_note text;

-- Apagar uma indicação zera recommendation_id nas respostas a ela.
create index if not exists idx_sm_recommendation
  on public.study_messages (recommendation_id)
  where recommendation_id is not null;

-- ------------------------------------------------------------
-- send_study_message
-- ------------------------------------------------------------
drop function if exists public.send_study_message(text, text, int, text, text, text);
drop function if exists public.send_study_message(text, text, int, text, text, text, uuid);

create function public.send_study_message(
  p_vol text default null,
  p_file text default null,
  p_topic_idx int default 0,
  p_poem_topic_id text default null,
  p_title text default null,
  p_body text default null,
  p_recommendation_id uuid default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
  v_rec public.study_recommendations%rowtype;
  v_vol text := p_vol;
  v_file text := p_file;
  v_topic int := coalesce(p_topic_idx, 0);
  v_poem text := nullif(trim(coalesce(p_poem_topic_id, '')), '');
  v_title text := nullif(trim(coalesce(p_title, '')), '');
  v_rec_id uuid;
  v_note text;
begin
  if v_user is null then
    raise exception 'auth required';
  end if;
  if nullif(trim(coalesce(p_body, '')), '') is null then
    raise exception 'mensagem vazia';
  end if;

  if p_recommendation_id is not null then
    select * into v_rec
      from public.study_recommendations r
     where r.id = p_recommendation_id and r.user_id = v_user;
    if not found then
      raise exception 'recomendação não encontrada';
    end if;
    v_rec_id := v_rec.id;
    v_note   := nullif(trim(coalesce(v_rec.note, '')), '');
    v_vol    := coalesce(v_rec.vol, 'audio');
    v_file   := coalesce(v_rec.file, v_rec.audio_path, 'audio');
    v_topic  := coalesce(v_rec.topic_idx, 0);
    v_poem   := nullif(trim(coalesce(v_rec.poem_topic_id, '')), '');
    v_title  := coalesce(v_title,
                         nullif(trim(coalesce(v_rec.poem_title, '')), ''),
                         nullif(trim(coalesce(v_rec.audio_title, '')), ''));
  end if;

  if v_vol is null or v_file is null then
    raise exception 'vol e file são obrigatórios';
  end if;

  insert into public.study_messages
    (user_id, vol, file, topic_idx, poem_topic_id, title_snapshot, body,
     recommendation_id, rec_note)
  values
    (v_user, v_vol, v_file, v_topic, v_poem, v_title, trim(p_body),
     v_rec_id, v_note)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.send_study_message(text, text, int, text, text, text, uuid) from public, anon;
grant execute on function public.send_study_message(text, text, int, text, text, text, uuid) to authenticated;

-- ------------------------------------------------------------
-- get_my_messages
-- ------------------------------------------------------------
drop function if exists public.get_my_messages();

create function public.get_my_messages()
returns table(
  id uuid,
  vol text,
  file text,
  topic_idx int,
  poem_topic_id text,
  title_snapshot text,
  title_pt text,
  title_ja text,
  body text,
  created_at timestamptz,
  admin_reply text,
  replied_at timestamptz,
  replied_by_name text,
  reply_seen_at timestamptz,
  recommendation_id uuid,
  rec_note text
)
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    return;
  end if;

  return query
  select
    m.id, m.vol, m.file, m.topic_idx, m.poem_topic_id,
    m.title_snapshot, t.title_pt, t.title_ja,
    m.body, m.created_at, m.admin_reply, m.replied_at,
    coalesce(p.display_name, '')::text as replied_by_name,
    m.reply_seen_at,
    m.recommendation_id, m.rec_note
  from public.study_messages m
  left join public.teachings_topics t
    on t.vol = m.vol and t.file = m.file and t.topic_idx = m.topic_idx
  left join public.user_profiles p
    on p.id = m.replied_by
  where m.user_id = v_user
  order by m.created_at desc;
end;
$$;

revoke all on function public.get_my_messages() from public, anon;
grant execute on function public.get_my_messages() to authenticated;

-- ------------------------------------------------------------
-- admin_get_messages
-- ------------------------------------------------------------
drop function if exists public.admin_get_messages();

create function public.admin_get_messages()
returns table(
  id uuid,
  user_id uuid,
  sender_name text,
  sender_email text,
  vol text,
  file text,
  topic_idx int,
  poem_topic_id text,
  title_snapshot text,
  title_pt text,
  title_ja text,
  body text,
  created_at timestamptz,
  admin_reply text,
  replied_at timestamptz,
  recommendation_id uuid,
  rec_note text
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'admin only';
  end if;

  return query
  select
    m.id, m.user_id,
    coalesce(p.display_name, '')::text as sender_name,
    coalesce(u.email, '')::text as sender_email,
    m.vol, m.file, m.topic_idx, m.poem_topic_id,
    m.title_snapshot, t.title_pt, t.title_ja,
    m.body, m.created_at, m.admin_reply, m.replied_at,
    m.recommendation_id, m.rec_note
  from public.study_messages m
  left join public.user_profiles p on p.id = m.user_id
  left join auth.users u on u.id = m.user_id
  left join public.teachings_topics t
    on t.vol = m.vol and t.file = m.file and t.topic_idx = m.topic_idx
  order by (m.admin_reply is null) desc, m.created_at desc;
end;
$$;

revoke all on function public.admin_get_messages() from public, anon;
grant execute on function public.admin_get_messages() to authenticated;

commit;

-- A API do Supabase só enxerga as funções novas depois de recarregar o esquema.
notify pgrst, 'reload schema';

-- ------------------------------------------------------------
-- Conferência (rode logado como usuário comum, não no SQL Editor):
--   select send_study_message(p_body => 'Obrigado, Reverendo.', p_recommendation_id => '<id de uma indicação sua>');
--   select recommendation_id, rec_note, body from get_my_messages() limit 1;
-- ------------------------------------------------------------
