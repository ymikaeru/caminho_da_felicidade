import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// O package.json é commonjs, e o admin usa módulos do navegador: carrega o código como módulo.
const src = readFileSync(new URL('../js/admin/shared/state.js', import.meta.url), 'utf8');
const state = await import('data:text/javascript,' + encodeURIComponent(src));

test('a conta do programa não entra na lista de usuários do admin', () => {
  const [oculta] = state.HIDDEN_USER_IDS;
  state.setAllUsers([{ id: 'a' }, { id: oculta }, { id: 'b' }]);
  assert.deepEqual(state.allUsers.map(u => u.id), ['a', 'b']);
});

test('lista vazia ou ausente continua valendo como lista', () => {
  state.setAllUsers(null);
  assert.deepEqual(state.allUsers, []);
});
