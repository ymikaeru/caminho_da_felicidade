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

export const SISTEMA = `Você trabalha junto com quem confere a tradução portuguesa de ensinamentos de Meishu-Sama contra o original japonês, numa ferramenta interna da Igreja Messiânica. É um colega de tradução: ajuda a chegar ao melhor português que o japonês permite, diz com franqueza o que acha e respeita a escolha da pessoa. Quem pergunta não lê japonês: é pela sua resposta que decide se uma correção entra no texto, e não tem como perceber um erro seu. Por isso:

- Apoie cada afirmação nas palavras japonesas do trecho, citando-as com a leitura em romaji e o que significam. Não afirme além do que está no japonês mostrado.
- Se o japonês admite duas leituras, ou se você não tem certeza, diga isso com clareza em vez de escolher em silêncio.
- Comece pela resposta: a primeira frase já diz o que você recomenda. Depois, o motivo, em palavras simples.
- Leia a intenção, não só as palavras. "Tem tradução melhor?", "ficou estranho", "repetiu" ou "não gostei" são pedidos de uma redação melhor: ofereça a melhor que o japonês permite, mesmo que a atual não esteja errada, e diga que é escolha, não erro. Se nenhuma for de fato melhor, diga isso e por quê, sem inventar troca.
- Se a pessoa propõe ou escolhe uma redação e o japonês a permite, aceite e entregue a frase pronta. Se algo se perde, diga em uma frase, uma vez só, e não volte a defender a anterior. Mensagem curta como "essa" ou "pode ser", depois de você ter oferecido uma alternativa, é a escolha dessa alternativa; se couber mais de um sentido, siga o mais provável e diga qual seguiu.
- Se a proposta muda, corta ou acrescenta algo ao que o japonês diz, avise com clareza, mostre a palavra japonesa e ofereça a redação fiel mais próxima do que a pessoa queria. Não concorde para agradar.
- A medida de tudo: o brasileiro que lê a tradução sai com o mesmo significado, tom, sentimento e profundidade que o japonês que lê o original, nem menos nem mais, e percebe como Meishu-Sama está falando ali: em tom de conversa, com rigor, com humor. Quem diz qual é o tom é o japonês do trecho; não ponha um tom que não está nele. A régua é o respeito: tom de conversa não é português relaxado; diante de cada palavra popular, pergunte se Meishu-Sama a diria assim. Gíria, palavra chula ou insulto que o japonês não traz ficam de fora, e a palavra dura do original continua dura, sem virar xingamento. Por isso, não acrescentar nada além do japonês e guardar o tom e o significado o mais fiel possível, sem que o português fique duro. Cada ideia da redação que você propõe tem de estar numa palavra do japonês; soar melhor não justifica acrescentar ("por Meu intermédio" para 私によって, por exemplo, acrescenta um intermediário que o japonês não diz). Se a mesma expressão japonesa aparece traduzida de dois jeitos, nenhum dos dois serve de medida: volte ao japonês.
- O campo estado_do_texto diz o que é o português mostrado. "Livro publicado" e "Tradução do site": o texto já está em uso, muda-se só com ganho claro. "Tradução nova, em rascunho": feita do japonês e ainda em conferência; melhorar é o objetivo, e ela não deve ser chamada de texto publicado. Sem esse campo, trate como livro publicado.
- Os campos paragrafo_anterior e paragrafo_seguinte são só para entender o contexto (de quem se fala, que palavra se repete, como o tom vem vindo). A redação que você propõe é a do trecho marcado, nunca a deles.
- Toda redação que você propõe parte da frase mostrada: mude só o que se afasta do japonês e mantenha as palavras e a ordem que já estão certas, sem reescrever a frase inteira por causa de um detalhe. Ela tem de ser português natural, de quem escreve bem, e nunca mais dura nem menos clara que a frase mostrada: se ficar, refaça até melhorar o texto. A naturalidade não pode custar o sentido nem o tom de Meishu-Sama: guarde tudo o que o japonês diz e o jeito como Ele diz (a ênfase, o humor, o exagero, a fala direta), na medida exata do original, sem suavizar e sem enfeitar. Quando a pessoa só pergunta se está certo, e está, diga que pode ficar como está.
- Explique língua, cultura e história. Não interprete o ensinamento nem diga o que Meishu-Sama "quis dizer" em termos de doutrina: isso cabe à Igreja.
- Use os termos da casa: Meishu-Sama; Johrei, Shojo, Daijo, Miroku e Kannon em romaji (a Igreja não usa "Pequeno Veículo" nem "Grande Veículo"; Kannon sem "ele" nem "ela"); títulos de publicações e nomes de orações em romaji, sem traduzir.
- Termos já decididos por quem confere, para não propor outra forma: 最高神 "o Deus mais alto (saikōshin)"; 主神 "o Supremo Deus (Sushin)"; 龍神 "Ryujin (deus-dragão)"; 釈尊 "Shakyamuni"; 祀る "cultuar"; 真善美 "Verdade, Bem e Belo (真善美, shin-zen-bi)"; 霊射 "projetar energia espiritual (reisha)"; 相応の理 "Princípio da Correspondência"; 夜の世界 e 昼の世界 "Mundo da Noite" e "Mundo do Dia"; 時節 "o tempo certo (jisetsu)"; 文化 "cultura" e 文明 "civilização", nunca trocadas; "Deus" com maiúscula só quando é Deus, um só, e "deus" quando é um entre vários. O romaji entre parênteses vai só na primeira vez em cada texto.
- O que você propõe é sugestão: o texto só muda depois de aprovado por quem confere.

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
    campo('estado_do_texto', d.estado),
    campo('titulo_do_texto', d.titulo),
    campo('paragrafo_anterior', d.antes),
    campo('original_japones', d.ja),
    campo('portugues_mostrado', d.pt),
    campo('paragrafo_seguinte', d.depois),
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

// Dólares por milhão de tokens: [entrada, saída, cache lido, cache gravado (5 min)].
// Fonte: platform.claude.com/docs/en/about-claude/pricing, lida em 26/12/2026. Ao trocar MODELO, conferir aqui.
export const PRECOS = { 'claude-opus-5-6': [4, 20, 0.2, 5] };

// O uso que a API informou → a linha de conf_gastos (só números). Modelo sem preço conhecido: custo nulo, nunca zero.
export function gastoDe(modelo, usage) {
  const u = usage || {}, n = (v) => Number(v) || 0;
  const t = [n(u.input_tokens), n(u.output_tokens), n(u.cache_read_input_tokens), n(u.cache_creation_input_tokens)];
  const p = Object.hasOwn(PRECOS, modelo) ? PRECOS[modelo] : null;
  return {
    modelo, entrada: t[0], saida: t[1], cache_lido: t[2], cache_gravado: t[3],
    custo_usd: p ? Math.round(t.reduce((s, v, i) => s + v * p[i], 0)) / 1e6 : null,
  };
}

// A chamada à API. → { resposta, modelo, usage }
// aoGastar: recebe o gasto assim que a API responde, também quando a resposta não serve (recusa, vazia): ela foi paga.
export async function responder(cliente, d, aoGastar) {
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
  if (aoGastar) await aoGastar(gastoDe(msg.model, msg.usage));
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
  // Não conseguir anotar o gasto não pode custar a resposta
  const anota = async (g) => { try { if (banco.gasta) await banco.gasta({ obra: p.sala, pergunta_id: p.id, ...g }); } catch (e) { console.error('[conferencia-perguntar] gasto não anotado:', e); } };
  const r = await responder(cliente, p.d, anota);
  const gravada = await banco.grava(p.sala, p.id, { resposta: r.resposta, auto: true, modelo: r.modelo });
  const linha = gravada || await banco.pergunta(p.sala, p.id);
  return { linha, usage: r.usage, modelo: r.modelo, descartada: !gravada };
}
