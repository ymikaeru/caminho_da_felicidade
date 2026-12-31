// Regras de supabase/migrations/user_profiles_presenca.sql, rodadas num Postgres de verdade em
// miniatura (PGlite), por cima de uma imitação do que existia em produção em 31/12/2026.
//
// O PGlite não é dependência do projeto. Para rodar (o mesmo de conferencia_sync.test.mjs):
//   npm install --prefix /algum/lugar @electric-sql/pglite
//   CONF_PGLITE=/algum/lugar/node_modules/@electric-sql/pglite/dist/index.js node --test tests/user_profiles_presenca.test.mjs
// Sem ele, os testes são pulados.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let PGlite = null;
try { ({ PGlite } = await import(process.env.CONF_PGLITE || '@electric-sql/pglite')); } catch { /* sem o pacote */ }
const pular = PGlite ? false : 'PGlite não instalado (ver o alto do arquivo)';

const MIGRACAO = fs.readFileSync(new URL('../supabase/migrations/user_profiles_presenca.sql', import.meta.url), 'utf8');

const ANA = '00000000-0000-0000-0000-00000000000a';   // usuária comum
const BETO = '00000000-0000-0000-0000-00000000000b';  // outro usuário comum
const ADM = '00000000-0000-0000-0000-00000000000c';   // admin

const ANTES = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text, last_sign_in_at timestamptz);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

  create table public.user_profiles (
    id uuid primary key, display_name text, role text not null default 'user',
    created_at timestamptz default now(), updated_at timestamptz default now(),
    last_seen_at timestamptz, admin_pin_hash text, preferred_lang text);
  create function public.is_admin() returns boolean language sql stable security definer set search_path = public
    as $$ select exists (select 1 from public.user_profiles where id = auth.uid() and role = 'admin') $$;
  create function public.protect_profile_privileged_cols() returns trigger language plpgsql security definer set search_path = public as $$
    begin
      if (new.role is distinct from old.role or new.admin_pin_hash is distinct from old.admin_pin_hash) and not public.is_admin() then
        raise exception 'Alteração de cargo ou PIN não é permitida.';
      end if;
      return new;
    end $$;
  create trigger trg_protect_profile_privileged_cols before update on public.user_profiles
    for each row execute function public.protect_profile_privileged_cols();
  alter table public.user_profiles enable row level security;
  create policy "Leitura permitida para logados" on public.user_profiles for select using (auth.uid() = id or public.is_admin());
  create policy "Admins alteram roles de geral" on public.user_profiles for update using (public.is_admin());
  create function public.admin_get_users() returns table(id uuid, display_name text) language sql security definer as $$ select null::uuid, null::text $$;

  insert into auth.users values ('${ANA}', 'ana@x', '2026-12-30 11:33:38+00'), ('${BETO}', 'beto@x', null), ('${ADM}', 'adm@x', now());
  insert into public.user_profiles (id, display_name, role) values ('${ANA}', 'Ana', 'user'), ('${BETO}', 'Beto', 'user'), ('${ADM}', 'Adm', 'admin');
`;

async function banco({ migrado = true } = {}) {
  const db = new PGlite();
  await db.exec(ANTES);
  if (migrado) { await db.exec(MIGRACAO); await db.exec(MIGRACAO); }  // idempotente
  return db;
}
// Roda como a API roda: papel authenticated (ou outro) + id de quem chama.
async function como(db, uid, sql, papel = 'authenticated') {
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid || ''}', false); set role ${papel};`);
  try { return await db.query(sql); } finally { await db.exec('reset role'); }
}
const presenca = id => `update public.user_profiles set last_seen_at = now() where id = '${id}'`;

test('antes: a presença do usuário comum não grava e não dá erro', { skip: pular }, async () => {
  const db = await banco({ migrado: false });
  assert.equal((await como(db, ANA, presenca(ANA))).affectedRows, 0);
});

test('o usuário comum grava a própria presença e o próprio idioma', { skip: pular }, async () => {
  const db = await banco();
  assert.equal((await como(db, ANA, presenca(ANA))).affectedRows, 1);
  assert.equal((await como(db, ANA, `update public.user_profiles set preferred_lang = 'ja' where id = '${ANA}'`)).affectedRows, 1);
});

test('não mexe na linha de outra pessoa, nem sem login', { skip: pular }, async () => {
  const db = await banco();
  assert.equal((await como(db, ANA, presenca(BETO))).affectedRows, 0);
  assert.equal((await como(db, '', presenca(ANA), 'anon')).affectedRows, 0);
});

test('não vira admin nem muda nome, PIN ou id', { skip: pular }, async () => {
  const db = await banco();
  const muda = campo => como(db, ANA, `update public.user_profiles set ${campo} where id = '${ANA}'`);
  await assert.rejects(muda("role = 'admin'"), /não é permitida/);
  for (const campo of ["display_name = 'X'", "admin_pin_hash = 'x'", 'created_at = now()', `id = '${BETO}'`]) {
    await assert.rejects(muda(campo), /permission denied/, campo);
  }
});

test('o admin continua trocando o cargo dos outros', { skip: pular }, async () => {
  const db = await banco();
  assert.equal((await como(db, ADM, `update public.user_profiles set role = 'admin' where id = '${BETO}'`)).affectedRows, 1);
});

test('admin_get_users traz o login para o admin e nada para os demais', { skip: pular }, async () => {
  const db = await banco();
  const { rows } = await como(db, ADM, 'select * from public.admin_get_users()');
  assert.equal(rows.length, 3);
  assert.equal(rows.find(r => r.id === ANA).last_sign_in_at.toISOString(), '2026-12-30T11:33:38.000Z');
  assert.equal(rows.find(r => r.id === BETO).last_sign_in_at, null);
  assert.equal((await como(db, ANA, 'select * from public.admin_get_users()')).rows.length, 0);
  await assert.rejects(como(db, '', 'select * from public.admin_get_users()', 'anon'), /permission denied/);
});
