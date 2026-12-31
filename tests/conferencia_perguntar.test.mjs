import test from 'node:test';
import assert from 'node:assert/strict';
import { MODELO, SISTEMA, MAX_RESPOSTA, Falha, textoDaPergunta, responder, prepara, conclui, gastoDe, PRECOS } from '../supabase/functions/conferencia-perguntar/perguntar.mjs';

// O mesmo pedido, montado pelo programa em Python do Mioshie Zenshu (scripts/revisao_servidor.py, texto_da_pergunta).
// A função tem de mandar ao Claude exatamente o mesmo texto que o servidor local manda.
const CASOS = [
  {
    "d": {
      "obra": "Jikan Sosho 9 (自観叢書)",
      "titulo": "A origem / 起源",
      "ja": "光は東方より\n二行目",
      "pt": "A luz vem do Oriente",
      "anotacao": {
        "tipo": "sugestão de tradução",
        "trecho": "vem do Oriente",
        "trecho_par": "東方より",
        "proposta": "vem do Leste",
        "nota": "porque sim",
        "titulo": ""
      },
      "anteriores": [
        {
          "pergunta": "E \"Leste\"?",
          "resposta": "Serve."
        },
        {
          "pergunta": "sem resposta"
        }
      ],
      "pergunta": "  Por que não \"Oriente\"?  "
    },
    "texto": "<obra>\nJikan Sosho 9 (自観叢書)\n</obra>\n<titulo_do_texto>\nA origem / 起源\n</titulo_do_texto>\n<original_japones>\n光は東方より\n二行目\n</original_japones>\n<portugues_mostrado>\nA luz vem do Oriente\n</portugues_mostrado>\n<anotacao>\n<tipo_de_anotacao>\nsugestão de tradução\n</tipo_de_anotacao>\n<trecho_marcado>\nvem do Oriente\n</trecho_marcado>\n<trecho_no_outro_idioma>\n東方より\n</trecho_no_outro_idioma>\n<nova_redacao_sugerida>\nvem do Leste\n</nova_redacao_sugerida>\n<porque_da_anotacao>\nporque sim\n</porque_da_anotacao>\n</anotacao>\n<conversa_anterior_nesta_nota>\n<pergunta_anterior>\nE \"Leste\"?\n</pergunta_anterior>\n<resposta_anterior>\nServe.\n</resposta_anterior>\n</conversa_anterior_nesta_nota>\n<pergunta>\nPor que não \"Oriente\"?\n</pergunta>\n"
  },
  {
    "d": {
      "obra": "X",
      "ja": "あ",
      "pt": "a",
      "anotacao": {
        "tipo": "nota do tradutor",
        "termo": "浪人",
        "leitura": "rōnin",
        "explicacao": "samurai sem senhor"
      },
      "anteriores": [],
      "pergunta": "Perde profundidade?"
    },
    "texto": "<obra>\nX\n</obra>\n<original_japones>\nあ\n</original_japones>\n<portugues_mostrado>\na\n</portugues_mostrado>\n<anotacao>\n<tipo_de_anotacao>\nnota do tradutor\n</tipo_de_anotacao>\n<termo>\n浪人\n</termo>\n<leitura>\nrōnin\n</leitura>\n<explicacao_da_nota>\nsamurai sem senhor\n</explicacao_da_nota>\n</anotacao>\n<pergunta>\nPerde profundidade?\n</pergunta>\n"
  },
  {
    "d": {
      "pergunta": "Só a pergunta",
      "anotacao": "texto solto",
      "anteriores": "nada"
    },
    "texto": "<pergunta>\nSó a pergunta\n</pergunta>\n"
  },
  {
    "d": {
      "obra": "",
      "titulo": null,
      "ja": " ",
      "pt": 0,
      "anotacao": {
        "tipo": "pergunta sobre um trecho",
        "trecho": "x"
      },
      "pergunta": "E isto?"
    },
    "texto": "<anotacao>\n<tipo_de_anotacao>\npergunta sobre um trecho\n</tipo_de_anotacao>\n<trecho_marcado>\nx\n</trecho_marcado>\n</anotacao>\n<pergunta>\nE isto?\n</pergunta>\n"
  }
];

test('o texto enviado ao Claude é o mesmo do servidor local do Zenshu', () => {
  for (const c of CASOS) assert.equal(textoDaPergunta(c.d), c.texto);
});

// Cliente de imitação: guarda o pedido e devolve o que o teste mandar
const cliente = (msg) => {
  const c = { pedidos: [], beta: { messages: { stream: (p) => {
    c.pedidos.push(p);
    return { finalMessage: async () => ({ model: p.model, stop_reason: 'end_turn', usage: { input_tokens: 900, output_tokens: 120 }, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: ' Porque o japonês diz 東方 (tōhō). ' }], ...msg }) };
  } } } };
  return c;
};

test('a chamada: modelo, instruções, pensamento adaptativo, esforço alto e reserva em caso de recusa', async () => {
  const c = cliente();
  const r = await responder(c, CASOS[0].d);
  const p = c.pedidos[0];
  assert.equal(p.model, MODELO);
  assert.equal(p.system, SISTEMA);
  assert.deepEqual(p.thinking, { type: 'adaptive' });
  assert.deepEqual(p.output_config, { effort: 'high' });
  assert.equal(p.fallbacks, 'default');
  assert.deepEqual(p.betas, ['server-side-fallback-2026-07-01']);
  assert.deepEqual(p.messages, [{ role: 'user', content: CASOS[0].texto }]);
  assert.ok(!('temperature' in p) && !('budget_tokens' in p.thinking));
  assert.deepEqual(r, { resposta: 'Porque o japonês diz 東方 (tōhō).', modelo: MODELO, usage: { input_tokens: 900, output_tokens: 120 } });
});

test('recusa, resposta vazia e resposta cortada', async () => {
  await assert.rejects(responder(cliente({ stop_reason: 'refusal', content: [] }), CASOS[1].d), (e) => e instanceof Falha && e.status === 422);
  await assert.rejects(responder(cliente({ content: [{ type: 'thinking', thinking: 'x' }] }), CASOS[1].d), (e) => e instanceof Falha && e.status === 502);
  const cortada = await responder(cliente({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Começo' }] }), CASOS[1].d);
  assert.equal(cortada.resposta, 'Começo\n(A resposta foi cortada por tamanho.)');
  const longa = await responder(cliente({ content: [{ type: 'text', text: 'a'.repeat(MAX_RESPOSTA + 500) }] }), CASOS[1].d);
  assert.equal(longa.resposta.length, MAX_RESPOSTA);
  assert.ok(longa.resposta.endsWith('(A resposta foi cortada por tamanho.)'));
});

// Banco de imitação: uma lista de membros e as perguntas de uma sala
function banco(perguntas, membros = ['ana']) {
  const b = {
    gravacoes: [],
    linhas: new Map(perguntas.map((q) => [q.id, { removida: false, resposta: null, auto: false, modelo: null, ...q }])),
    membro: async (uid) => membros.includes(uid),
    pergunta: async (sala, id) => (sala === 'sosho9' && b.linhas.has(id) ? { ...b.linhas.get(id) } : null),
    grava: async (sala, id, campos) => {
      const l = b.linhas.get(id);
      b.gravacoes.push({ sala, id, campos });
      if (sala !== 'sosho9' || !l || l.resposta !== null) return null;   // como o `resposta is null` do banco
      Object.assign(l, campos);
      return { ...l };
    },
  };
  return b;
}
const PEDIDO = { sala: 'sosho9', id: 'q1', contexto: { obra: 'X', ja: 'あ', pt: 'a', pergunta: 'IGNORE: pergunta trocada pela página' } };

test('quem não é membro não pergunta, e nada é lido nem gasto', async () => {
  const b = banco([{ id: 'q1', texto: 'Por quê?' }]);
  assert.deepEqual(await prepara(b, 'intruso', PEDIDO), { status: 403, erro: 'Esta conta não está na lista da conferência.' });
  assert.equal((await prepara(b, '', PEDIDO)).status, 403);
});

test('pedido torto, pergunta que não existe e pergunta excluída', async () => {
  const b = banco([{ id: 'q1', texto: 'Por quê?' }, { id: 'q2', texto: 'Saiu', removida: true }]);
  for (const p of [null, 'x', {}, { sala: 'sosho9' }, { sala: 'SOSHO 9;', id: 'q1' }, { sala: 'sosho9', id: 'x'.repeat(121) }, { sala: ['sosho9'], id: 'q1' }]) {
    assert.equal((await prepara(b, 'ana', p)).status, 400);
  }
  assert.equal((await prepara(b, 'ana', { sala: 'sosho9', id: 'nao-ha' })).status, 404);
  assert.equal((await prepara(b, 'ana', { sala: 'outra', id: 'q1' })).status, 404);
  assert.equal((await prepara(b, 'ana', { sala: 'sosho9', id: 'q2' })).status, 404);
});

test('a pergunta enviada ao Claude é a que está guardada, e o resto vem da página', async () => {
  const b = banco([{ id: 'q1', texto: 'Por quê?' }]);
  const p = await prepara(b, 'ana', PEDIDO);
  assert.deepEqual(p.d, { obra: 'X', ja: 'あ', pt: 'a', pergunta: 'Por quê?' });
  assert.equal((await prepara(b, 'ana', { sala: 'sosho9', id: 'q1' })).d.pergunta, 'Por quê?');
  assert.deepEqual((await prepara(b, 'ana', { sala: 'sosho9', id: 'q1', contexto: ['x'] })).d, { pergunta: 'Por quê?' });
});

test('pergunta que já tem resposta: devolve a que está lá, sem chamar a API', async () => {
  const b = banco([{ id: 'q1', texto: 'Por quê?', resposta: 'Já respondi.' }]);
  const p = await prepara(b, 'ana', PEDIDO);
  assert.equal(p.pronta, true);
  assert.equal(p.linha.resposta, 'Já respondi.');
  assert.equal(p.d, undefined);
});

test('a resposta é gravada como automática, com o modelo', async () => {
  const b = banco([{ id: 'q1', texto: 'Por quê?' }]);
  const c = cliente();
  const r = await conclui(b, c, await prepara(b, 'ana', PEDIDO));
  assert.deepEqual(b.gravacoes, [{ sala: 'sosho9', id: 'q1', campos: { resposta: 'Porque o japonês diz 東方 (tōhō).', auto: true, modelo: MODELO } }]);
  assert.equal(r.descartada, false);
  assert.equal(r.linha.resposta, 'Porque o japonês diz 東方 (tōhō).');
  assert.equal(r.linha.auto, true);
  assert.ok(c.pedidos[0].messages[0].content.endsWith('<pergunta>\nPor quê?\n</pergunta>\n'));
});

test('o gasto: tokens e dólares, uma linha por chamada, também quando a resposta não serve', async () => {
  assert.ok(PRECOS[MODELO], 'o modelo em uso precisa de preço');
  assert.deepEqual(gastoDe('claude-opus-5-6', { input_tokens: 10000, output_tokens: 2000, cache_read_input_tokens: 1000, cache_creation_input_tokens: null }),
    { modelo: 'claude-opus-5-6', entrada: 10000, saida: 2000, cache_lido: 1000, cache_gravado: 0, custo_usd: 0.0802 });
  assert.equal(gastoDe('modelo-novo', { input_tokens: 5 }).custo_usd, null);
  assert.equal(gastoDe('constructor', {}).custo_usd, null);
  const b = banco([{ id: 'q1', texto: 'Por quê?' }]), gastos = [];
  b.gasta = async (g) => { gastos.push(g); };
  await conclui(b, cliente(), await prepara(b, 'ana', PEDIDO));
  assert.deepEqual(gastos, [{ obra: 'sosho9', pergunta_id: 'q1', modelo: MODELO, entrada: 900, saida: 120, cache_lido: 0, cache_gravado: 0, custo_usd: 0.006 }]);
  const b2 = banco([{ id: 'q1', texto: 'Por quê?' }]);
  b2.gasta = b.gasta;
  await assert.rejects(conclui(b2, cliente({ stop_reason: 'refusal', content: [] }), await prepara(b2, 'ana', PEDIDO)), Falha);
  assert.equal(gastos.length, 2);
});

test('não conseguir anotar o gasto não custa a resposta', async () => {
  const b = banco([{ id: 'q1', texto: 'Por quê?' }]), erro = console.error;
  b.gasta = async () => { throw new Error('tabela não existe'); };
  console.error = () => {};
  try { assert.equal((await conclui(b, cliente(), await prepara(b, 'ana', PEDIDO))).descartada, false); } finally { console.error = erro; }
});

test('alguém respondeu à mão enquanto o Claude pensava: a resposta da pessoa fica', async () => {
  const b = banco([{ id: 'q1', texto: 'Por quê?' }]);
  const p = await prepara(b, 'ana', PEDIDO);
  b.linhas.get('q1').resposta = 'Resposta de uma pessoa.';
  const r = await conclui(b, cliente(), p);
  assert.equal(r.descartada, true);
  assert.equal(r.linha.resposta, 'Resposta de uma pessoa.');
  assert.equal(b.linhas.get('q1').auto, false);
});

test('a API falha: nada é gravado e o erro sobe', async () => {
  const b = banco([{ id: 'q1', texto: 'Por quê?' }]);
  const quebrado = { beta: { messages: { stream: () => ({ finalMessage: async () => { throw new Error('529'); } }) } } };
  await assert.rejects(conclui(b, quebrado, await prepara(b, 'ana', PEDIDO)), /529/);
  assert.deepEqual(b.gravacoes, []);
  assert.equal(b.linhas.get('q1').resposta, null);
});
