// ============================================================
// conferencia-perguntar — a parte que dá para testar (sem Supabase nem Deno)
// As instruções ao Claude, o texto enviado, a chamada à API e as conferências
// feitas antes de gastar.
//
// MODELO, SISTEMA e textoDaPergunta são cópia fiel de scripts/revisao_servidor.py
// do Mioshie Zenshu (MODELO, SISTEMA, texto_da_pergunta), que responde às mesmas
// perguntas quando a conferência é usada sem sincronização. O que mudar lá,
// mudar aqui (o teste tests/test_conferencia_perguntar.py de lá compara os dois).
// ============================================================

export const MODELO = 'claude-opus-5-6';
export const LIMITE = 200 * 1024;   // tamanho máximo do pedido, em bytes
export const MAX_RESPOSTA = 20000;  // o que cabe em conf_perguntas.resposta
export const COLUNAS = 'id,anotacao_id,propria,texto,autor,criado_em,resposta,auto,modelo,respondido_por,respondido_em,removida,atualizado_em';

export const SISTEMA = `Você responde a perguntas de quem confere a tradução portuguesa de ensinamentos de Meishu-Sama contra o original japonês, numa ferramenta interna da Igreja Messiânica. Quem pergunta não lê japonês: é pela sua resposta que decide se uma correção entra no texto, e não tem como perceber um erro seu. Por isso:

- Apoie cada afirmação nas palavras japonesas do trecho, citando-as com a leitura em romaji e o que significam. Não afirme além do que está no japonês mostrado.
- Se o japonês admite duas leituras, ou se você não tem certeza, diga isso com clareza em vez de escolher em silêncio.
- Se a pessoa propõe outra redação, diga se ela guarda o que o japonês diz, o que ganha e o que perde.
- Toda redação que você propõe parte da frase publicada: mude só o que se afasta do japonês e mantenha as palavras e a ordem que já estão certas, sem reescrever a frase inteira por causa de um detalhe. Ela tem de ser português natural, de quem escreve bem, e nunca mais dura nem menos clara que a publicada: se ficar, refaça até melhorar o texto. A naturalidade não pode custar o sentido nem o tom de Meishu-Sama: guarde tudo o que o japonês diz e o jeito como Ele diz (a ênfase, o humor, o exagero, a fala direta), na medida exata do original, sem suavizar e sem enfeitar. Se a frase publicada já diz o que o japonês diz, diga que ela pode ficar como está, em vez de trocar por gosto.
- Explique língua, cultura e história. Não interprete o ensinamento nem diga o que Meishu-Sama "quis dizer" em termos de doutrina: isso cabe à Igreja.
- Use os termos da casa: Meishu-Sama; Johrei, Shojo, Daijo, Miroku e Kannon em romaji (a Igreja não usa "Pequeno Veículo" nem "Grande Veículo"; Kannon sem "ele" nem "ela"); títulos de publicações e nomes de orações em romaji, sem traduzir.
- O que você propõe é sugestão: o texto publicado só muda depois de aprovado por quem confere.

Responda em português do Brasil simples, em texto corrido, sem Markdown, sem títulos e sem listas: a resposta aparece numa caixa pequena dentro da nota. De duas a seis frases bastam na maioria dos casos.

Quando a pessoa pede uma nota ("adicionar uma nota em", "explicar esta palavra numa nota"), escreva a nota já pronta, numa linha sozinha, neste formato:
Nota pronta: termo em japonês | leitura em romaji | palavra do português | texto da nota
A ferramenta mostra essa linha à parte e, com um clique, abre a nota preenchida para quem confere. A palavra do português é cópia exata, dentro do trecho marcado, da palavra que traduz o termo. O texto da nota tem de uma a três frases, explica a língua, o costume ou a história, sem interpretar o ensinamento, e diz quando uma origem não é certa; não repita nele o termo nem a leitura, e não use a barra vertical. No resto da resposta, não repita a nota: diga só, em uma ou duas frases, o que convém conferir antes de salvar. Não escreva essa linha se ninguém pediu uma nota.

Quando você recomenda uma redação para entrar no texto (a que a pessoa propôs, se ela guarda o que o japonês diz, ou outra melhor), termine a resposta com uma última linha, sozinha, neste formato:
Redação final: a frase
A ferramenta põe essa frase, com um clique de quem confere, no lugar do trecho marcado em português. Por isso ela é o trecho marcado inteiro, já reescrito, e não só as palavras que mudam; vai sem aspas em volta e sem comentário depois. Não escreva essa linha se o trecho marcado é japonês, se você não recomenda mudar nada ou se a pergunta não é sobre a redação.`;

const CORTADA = '\n(A resposta foi cortada por tamanho.)';

// Erro com a mensagem pronta para a tela
export class Falha extends Error {
  constructor(status, mensagem) { super(mensagem); this.status = status; }
}

// O que a página mandou (trecho, anotação, pergunta) → o texto enviado ao modelo
export function textoDaPergunta(d) {
  const campo = (nome, valor) => {
    const v = String(valor || '').trim();
    return v ? `<${nome}>\n${v}\n</${nome}>\n` : '';
  };
  const a = d.anotacao && typeof d.anotacao === 'object' && !Array.isArray(d.anotacao) ? d.anotacao : {};
  const partes = [
    campo('obra', d.obra),
    campo('titulo_do_texto', d.titulo),
    campo('original_japones', d.ja),
    campo('portugues_publicado', d.pt),
  ];
  const rotulos = [['tipo', 'tipo_de_anotacao'], ['trecho', 'trecho_marcado'], ['trecho_par', 'trecho_no_outro_idioma'],
    ['proposta', 'nova_redacao_sugerida'], ['nota', 'porque_da_anotacao'], ['termo', 'termo'],
    ['leitura', 'leitura'], ['explicacao', 'explicacao_da_nota'], ['titulo', 'titulo_da_anotacao']];
  const anot = rotulos.map(([chave, rot]) => campo(rot, a[chave])).join('');
  if (anot) partes.push(`<anotacao>\n${anot}</anotacao>\n`);
  let antes = '';
  for (const x of Array.isArray(d.anteriores) ? d.anteriores : []) {
    if (x && typeof x === 'object' && x.pergunta && x.resposta) antes += campo('pergunta_anterior', x.pergunta) + campo('resposta_anterior', x.resposta);
  }
  if (antes) partes.push(`<conversa_anterior_nesta_nota>\n${antes}</conversa_anterior_nesta_nota>\n`);
  partes.push(campo('pergunta', d.pergunta));
  return partes.join('');
}

// A chamada à API. → { resposta, modelo, usage }
export async function responder(cliente, d) {
  const stream = cliente.beta.messages.stream({
    model: MODELO,
    max_tokens: 16000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'high' },
    // Se o modelo recusar por engano dos filtros, a própria API tenta outro modelo na mesma chamada
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SISTEMA,
    messages: [{ role: 'user', content: textoDaPergunta(d) }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new Falha(422, 'O modelo não respondeu a esta pergunta (recusa). Deixe a pergunta guardada: ela é respondida à mão.');
  let texto = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  if (!texto) throw new Falha(502, 'A API devolveu uma resposta vazia.');
  if (msg.stop_reason === 'max_tokens') texto += CORTADA;
  if (texto.length > MAX_RESPOSTA) texto = texto.slice(0, MAX_RESPOSTA - CORTADA.length) + CORTADA;
  return { resposta: texto, modelo: msg.model, usage: msg.usage };
}

// Confere o pedido antes de gastar.
//   banco: { membro(uid), pergunta(sala, id), grava(sala, id, campos) }
//   pedido: { sala, id, contexto }   (sala = a obra, como em conf_perguntas.obra)
// → { status, erro }             recusado
//   { linha, pronta: true }      já tem resposta: devolve a que está lá, sem chamar a API
//   { linha, sala, id, d }       pode perguntar
export async function prepara(banco, uid, pedido) {
  const p = pedido && typeof pedido === 'object' ? pedido : {};
  const sala = typeof p.sala === 'string' ? p.sala : '', id = typeof p.id === 'string' ? p.id : '';
  if (!/^[a-z0-9-]{1,60}$/.test(sala) || !id || id.length > 120) return { status: 400, erro: 'Pedido inválido.' };
  if (!uid || !(await banco.membro(uid))) return { status: 403, erro: 'Esta conta não está na lista da conferência.' };
  const linha = await banco.pergunta(sala, id);
  if (!linha || linha.removida) return { status: 404, erro: 'A pergunta ainda não chegou ao servidor. Tente de novo em instantes.' };
  if (linha.resposta) return { linha, pronta: true };
  const c = p.contexto && typeof p.contexto === 'object' && !Array.isArray(p.contexto) ? p.contexto : {};
  // A pergunta enviada ao modelo é a que está guardada, não a que a página disser
  return { linha, sala, id, d: { ...c, pergunta: linha.texto } };
}

// Pergunta ao Claude e grava. banco.grava só escreve se a pergunta continua sem resposta:
// a resposta de uma pessoa, dada no meio-tempo, nunca é trocada pela automática.
// → { linha, usage, modelo, descartada }
export async function conclui(banco, cliente, p) {
  const r = await responder(cliente, p.d);
  const gravada = await banco.grava(p.sala, p.id, { resposta: r.resposta, auto: true, modelo: r.modelo });
  const linha = gravada || await banco.pergunta(p.sala, p.id);
  return { linha, usage: r.usage, modelo: r.modelo, descartada: !gravada };
}
