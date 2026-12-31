import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// O package.json é commonjs, e o admin usa módulos do navegador: carrega o código como módulo.
const src = readFileSync(new URL('../js/admin/shared/user-access.js', import.meta.url), 'utf8');
const { activityLabel, lastAccess } = await import('data:text/javascript,' + encodeURIComponent(src));

test('sem presença nem login: nunca acessou', () => {
  assert.equal(activityLabel({ active_days: 0, last_seen_at: null, last_sign_in_at: null }), 'Nunca acessou');
});

test('entrou sem abrir Ensinamento: aparece pelo login do Supabase', () => {
  assert.equal(activityLabel({ active_days: 0, last_seen_at: null, last_sign_in_at: '2026-12-30T11:33:38Z' }),
    'Sem leituras · acessou 30/12/2026');
});

test('banco sem a coluna nova (função antiga) continua funcionando', () => {
  assert.equal(activityLabel({ active_days: 0, last_seen_at: '2026-12-30T11:33:38Z' }), 'Sem leituras · acessou 30/12/2026');
});

test('leu e voltou outro dia sem ler: mostra as duas datas', () => {
  assert.equal(activityLabel({ active_days: 5, last_visit: '2026-08-23T22:06:46Z', last_seen_at: '2026-08-23T22:06:46Z', last_sign_in_at: '2026-10-16T13:45:17Z' }),
    '5 dias ativos · última leitura: 23/08/2026 · último acesso: 16/10/2026');
});

test('acesso no mesmo dia da leitura, ou login antigo: só a leitura', () => {
  assert.equal(activityLabel({ active_days: 1, last_visit: '2026-12-28T19:26:34Z', last_seen_at: '2026-12-28T19:26:43Z', last_sign_in_at: '2026-06-03T16:23:34Z' }),
    '1 dia ativo · última leitura: 28/12/2026');
});

test('lastAccess fica com a data mais recente', () => {
  assert.equal(lastAccess({ last_seen_at: '2026-01-02T00:00:00Z', last_sign_in_at: '2026-01-01T00:00:00Z' }).toISOString(), '2026-01-02T00:00:00.000Z');
  assert.equal(lastAccess({}), null);
});
