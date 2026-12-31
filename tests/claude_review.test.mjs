import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { toText, review, dictionary, userMessage, costUsd, SCHEMA } from '../supabase/functions/claude-review/review.mjs';

// O package.json é commonjs e o arquivo é módulo de navegador: carrega pelo texto.
const { locate, applyCorrection, markChanges, markFirst } = await import('data:text/javascript,'
  + encodeURIComponent(fs.readFileSync(new URL('../js/admin/shared/correcao-texto.js', import.meta.url), 'utf8')));

const HTML = '<b>Título</b><br/>\nPrimeira frase com  espaços. Segunda frase <i>marcada</i> aqui.<br/>\nTerceira frase.';

test('troca o trecho sem mexer no resto do HTML', () => {
  const r = applyCorrection(HTML, 'Primeira frase com espaços.', 'Frase nova.');
  assert.equal(r.html, HTML.replace('Primeira frase com  espaços.', 'Frase nova.'));
});

test('recusa trecho ausente, repetido ou com formatação no meio', () => {
  assert.equal(locate(HTML, 'não existe').error, 'ausente');
  assert.equal(locate(HTML, 'frase').error, 'repetido');
  assert.equal(locate(HTML, 'Segunda frase marcada').error, 'formatado');
  assert.equal(locate(HTML, '').error, 'ausente');
});

test('a proposta não consegue pôr tags no texto', () => {
  assert.ok(!applyCorrection(HTML, 'Terceira frase.', '<script>x</script>').html.includes('<script>'));
});

test('o que o Claude copia do texto enviado é achado no HTML original', () => {
  for (const line of toText(HTML).split('\n').filter(l => !l.includes('marcada'))) assert.ok(!locate(HTML, line).error, line);
});

const client = (out, extra = {}) => ({ beta: { messages: { stream: (p) => {
  client.last = p;
  return { finalMessage: async () => ({ model: p.model, stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 1000, output_tokens: 2000 }, ...extra }) };
} } } });

test('separa correções de notas e joga fora as vazias ou iguais', async () => {
  const r = await review(client({
    resumo: 'ok',
    correcoes: [{ peso: 'sentido', ja: 'x', pt: 'a', proposta: 'b', motivo: 'm' }, { peso: 'polimento', ja: 'x', pt: 'a', proposta: 'a ', motivo: 'm' }],
    notas: [{ ja: 'x', pt: 'p', termo: '', leitura: '', curta: 'c', mais: '' }, { ja: 'x', pt: '', termo: '', leitura: '', curta: 'c', mais: '' }],
  }), { ja: '日', pt: 'dia', report: { text: 'dia', kind: 'context' } });
  assert.deepEqual(r.items.map(i => [i.tipo, i.estado]), [['correcao', 'aberta'], ['nota', 'aberta']]);
  assert.equal(r.cost, 0.044);
  assert.match(client.last.messages[0].content, /perdeu detalhes na tradução/);
});

test('prévia marca as mudanças no lugar e não perde texto', () => {
  const html = '<b>Um</b> gato preto. Dois cães. Três aves.';
  const r = markChanges(html, [
    { id: 0, pt: 'gato preto', proposta: 'gato <branco>', estado: 'aceita' },
    { id: 1, pt: 'x', proposta: 'Três aves', estado: 'salva' },
    { id: 2, pt: 'não existe', proposta: 'z', estado: 'aberta' },
    { id: 3, pt: 'preto. Dois', proposta: 'cruza com a 0', estado: 'aberta' },
  ]);
  assert.deepEqual(r.missing, [2, 3]);
  assert.match(r.html, /<ins>gato &lt;branco&gt;<\/ins>/);
  assert.equal(r.html.replace(/<ins>.*?<\/ins>/, 'gato preto').replace(/<\/?span[^>]*>/g, ''), html);
  // Nota: grifa a primeira vez sem formatação no meio.
  assert.equal(markFirst('<b>a</b>b ab', 'ab', 'tx-nota', 7), '<b>a</b>b <span class="tx-ch tx-nota" data-ch="7">ab</span>');
  assert.equal(markFirst('abc', 'x', 'tx-nota', 7), null);
});

test('termo com verbete aprovado usa o texto aprovado, o mais recente', async () => {
  const v = (term, short_text, updated_at) => ({ term, reading: 'r', short_text, more_text: '', updated_at });
  const entries = dictionary([v('甲', 'antigo', '2026-01-01'), v('甲 ', 'aprovado', '2026-02-01'), v('乙', 'outro', '2026-01-01'), v('', 'sem termo', '2026-03-01')]);
  assert.deepEqual(entries.map(e => e.short_text), ['aprovado', 'outro']);
  const nota = (termo) => ({ ja: termo, pt: 'p', termo, leitura: 'x', curta: 'do Claude', mais: 'm' });
  const r = await review(client({ resumo: '', correcoes: [], notas: [nota('甲'), nota('丙')] }), { ja: '甲と丙', pt: 'p', entries });
  assert.deepEqual(r.items.map(i => [i.curta, !!i.verbete]), [['aprovado', true], ['do Claude', false]]);
  const msg = userMessage({ ja: '甲と丙', pt: 'p', entries });
  assert.match(msg, /<verbetes>\n甲\n<\/verbetes>/);

  // Termo que já tem nota neste Ensinamento não volta como sugestão.
  const again = { ja: '甲と丙', pt: 'p', entries, noted: ['甲'] };
  assert.match(userMessage(again), /<ja_tem_nota>\n甲\n<\/ja_tem_nota>/);
  assert.doesNotMatch(userMessage(again), /<verbetes>/);
  const r2 = await review(client({ resumo: '', correcoes: [], notas: [nota('甲'), nota('丙')] }), again);
  assert.deepEqual(r2.items.map(i => i.termo), ['丙']);
});

test('recusa e corte viram erro, com o custo junto', async () => {
  for (const stop_reason of ['refusal', 'max_tokens']) {
    await assert.rejects(review(client({}, { stop_reason }), { ja: 'a', pt: 'b' }), e => e.cost > 0);
  }
  assert.equal(costUsd(null), 0);
  assert.equal(costUsd({ input_tokens: 1e6, output_tokens: 1e6 }, 'claude-fable-5-2'), 48);
});

test('esquema: todo objeto é fechado e exige todos os campos', () => {
  const walk = (s) => {
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false);
      assert.deepEqual(s.required, Object.keys(s.properties));
      Object.values(s.properties).forEach(walk);
    } else if (s.type === 'array') walk(s.items);
  };
  walk(SCHEMA);
});
