// ============================================================
// build_pontos_mapa.mjs
// Gera site_data/pontos_mapa.js — a concordância do "Mapa dos Pontos
// Vitais do Johrei" (mapa-pontos-vitais.html): mioshiec2, nº 72–98
// (JK1–JK26 + JKzyunzyo), TÓPICO A TÓPICO — mais os tópicos dos OUTROS
// capítulos do volume em que Meishu-Sama diz onde ministrar (saem com x:1 e
// vêm depois dos nº 72–98 em cada lista).
//
// Fonte curada: data/pontos_mapa.json — um registro por tópico:
//   { f, i, t, tj, a, tipo, cat, cond: [nomes], esp, med,
//     pts: [[ponto, principal]]  ou  [[ponto, principal, [condições a que ele se refere]]] }
// esp / med = causa citada na RESPOSTA de Meishu-Sama (não na pergunta do fiel):
// espiritual / remédios ou tratamento médico, cirurgia inclusive. Alimentam o filtro por causa.
// Só etiquetas e títulos. O TEXTO do Ensinamento NÃO entra no repositório
// (o repo é público; o acervo fica no Storage, atrás do login).
//
// DISCIPLINA: o mapa INDEXA os Ensinamentos e aponta para eles; nunca
// prescreve. Cada ponto registrado foi tirado da fala de Meishu-Sama no
// tópico. Errar um ponto é pior que omitir: na dúvida, tire a etiqueta.
//
// Corrigir a classificação = editar data/pontos_mapa.json (ou as tabelas
// PONTOS / CATS / COND_JA abaixo) e rodar
//   node scripts/build_pontos_mapa.mjs
//   node scripts/bump-versions.mjs bump pontos_mapa.js
// ============================================================
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const VOL = 'mioshiec2';

// ---- 1. Pontos (vocabulário fechado) ----------------------------------------
// g  = grupo na lista "Pelo corpo"  (cabeca | tronco_f | tronco_c | membros | livre)
// d  = o que o ponto abrange (aparece no detalhe)
// kw = alternativas de regex (sem flags) para realçar o ponto no texto PT
const PONTOS = [
  { id: 'cabeca', g: 'cabeca', pt: 'Cabeça (em geral)', ja: '頭', d: 'Cabeça ou cérebro, quando o texto não diz a parte.',
    kw: 'cabeça|cérebro|cerebral' },
  { id: 'topo', g: 'cabeca', pt: 'Alto da cabeça', ja: '頭頂部', d: 'Topo, centro ou coroa da cabeça.',
    kw: 'topo da cabeça|alto da cabeça|centro da cabeça|parte superior da cabeça|vértice' },
  { id: 'fronte', g: 'cabeca', pt: 'Testa e região frontal', ja: '前頭部', d: 'Testa, lobo frontal, parte da frente da cabeça.',
    kw: 'testa|região frontal|lobo frontal|parte frontal|fronte|frontais|frontal' },
  { id: 'temporas', g: 'cabeca', pt: 'Têmporas', ja: 'こめかみ・側頭部', d: 'Têmporas e lateral da cabeça.',
    kw: 'têmporas?|lateral da cabeça|laterais da cabeça|região temporal' },
  { id: 'occipital', g: 'cabeca', pt: 'Região occipital', ja: '後頭部', d: 'Parte de trás da cabeça, cerebelo.',
    kw: 'região occipital|occipital|occipício|parte de trás da cabeça|parte posterior da cabeça|cerebelo' },
  { id: 'bulbo', g: 'cabeca', pt: 'Bulbo raquidiano e nuca', ja: '延髄', d: 'Bulbo raquidiano, nuca, base do crânio.',
    kw: 'bulbo raquidiano|bulbo|nuca|medula oblonga' },
  { id: 'olhos', g: 'cabeca', pt: 'Olhos', ja: '眼', d: 'Olhos, pálpebras, atrás dos olhos.',
    kw: 'olhos?|pálpebras?|globo ocular' },
  { id: 'ouvidos', g: 'cabeca', pt: 'Ouvidos e parótidas', ja: '耳・耳下腺', d: 'Ouvidos, atrás e abaixo da orelha, glândula parótida.',
    kw: 'ouvidos?|orelhas?|parótidas?|glândulas? parótidas?' },
  { id: 'nariz', g: 'cabeca', pt: 'Nariz', ja: '鼻', d: 'Nariz, fundo do nariz, seios da face.',
    kw: 'nariz|narinas?|nasal|nasais' },
  { id: 'boca', g: 'cabeca', pt: 'Boca e dentes', ja: '口・歯', d: 'Boca, dentes, gengiva, língua.',
    kw: 'boca|dentes?|gengivas?|língua|lábios?' },
  { id: 'face', g: 'cabeca', pt: 'Face e maxilar', ja: '顔・顎', d: 'Rosto, bochecha, maxilar, queixo.',
    kw: 'rosto|face|bochechas?|maxilar|mandíbula|queixo' },
  { id: 'garganta', g: 'cabeca', pt: 'Garganta', ja: '咽喉', d: 'Garganta, amígdalas, laringe, frente do pescoço.',
    kw: 'garganta|amígdalas?|laringe|faringe|tireoide' },
  { id: 'linfa_pescoco', g: 'cabeca', pt: 'Gânglios linfáticos do pescoço', ja: '頸部淋巴腺', d: 'Glândulas linfáticas cervicais, lateral do pescoço.',
    kw: 'glândulas? linfáticas?(?: cervica(?:l|is)| do pescoço| da região cervical)?|gânglios? linfáticos?(?: cervica(?:l|is)| do pescoço)?|linfonodos?' },
  { id: 'pescoco', g: 'cabeca', pt: 'Pescoço', ja: '頸', d: 'Pescoço em geral, ao redor e na base.',
    kw: 'pescoço|região cervical|cervical' },

  { id: 'ombros', g: 'tronco_f', pt: 'Ombros', ja: '肩', d: 'Ombros.', kw: 'ombros?' },
  { id: 'axila', g: 'tronco_f', pt: 'Axilas', ja: '腋の下', d: 'Axila, base do braço.', kw: 'axilas?|base dos? braços?' },
  { id: 'peito', g: 'tronco_f', pt: 'Peito e pulmões', ja: '胸・肺', d: 'Peito, pulmões, costelas, mamas.',
    kw: 'peito|tórax|pulmões|pulmão|costelas?|mamas?|seios?|brônquios' },
  { id: 'coracao', g: 'tronco_f', pt: 'Coração', ja: '心臓', d: 'Coração e a região à sua volta.', kw: 'coração' },
  { id: 'estomago', g: 'tronco_f', pt: 'Estômago', ja: '胃', d: 'Estômago, boca do estômago, diafragma.',
    kw: 'estômago|boca do estômago|epigástrio|diafragma|esôfago' },
  { id: 'figado', g: 'tronco_f', pt: 'Fígado', ja: '肝臓', d: 'Fígado e vesícula.', kw: 'fígado|vesícula' },
  { id: 'baco', g: 'tronco_f', pt: 'Baço e pâncreas', ja: '脾臓・膵臓', d: 'Baço e pâncreas.', kw: 'baço|pâncreas' },
  { id: 'abdomen', g: 'tronco_f', pt: 'Abdômen e intestinos', ja: '腹・腸', d: 'Ventre em geral, intestinos, umbigo, peritônio, flancos.',
    kw: 'abdômen|abdominal|ventre|barriga|intestinos?|umbigo|peritônio|flancos?' },
  { id: 'apendice', g: 'tronco_f', pt: 'Apêndice', ja: '盲腸', d: 'Região do apêndice.', kw: 'apêndice' },
  { id: 'baixo_ventre', g: 'tronco_f', pt: 'Baixo-ventre', ja: '下腹部', d: 'Baixo-ventre, bexiga, útero, ovários.',
    kw: 'baixo[- ]ventre|bexiga|útero|ovários?|púbis|região pubiana' },
  { id: 'virilha', g: 'tronco_f', pt: 'Virilha', ja: '鼠蹊部', d: 'Virilha, região inguinal, base das pernas.',
    kw: 'virilhas?|região inguinal|inguina(?:l|is)|base das? pernas?|raiz das? pernas?' },
  { id: 'genitais', g: 'tronco_f', pt: 'Órgãos genitais', ja: '陰部', d: 'Órgãos genitais, períneo, uretra.',
    kw: 'genitais|genital|testículos?|períneo|uretra|vulva' },

  { id: 'costas', g: 'tronco_c', pt: 'Costas', ja: '背中', d: 'Costas, escápulas, meio das costas.',
    kw: 'costas|omoplatas?|escápulas?' },
  { id: 'coluna', g: 'tronco_c', pt: 'Coluna', ja: '脊柱', d: 'Coluna, vértebras, medula espinhal.',
    kw: 'coluna|espinha|vértebras?|medula espinhal' },
  { id: 'rins', g: 'tronco_c', pt: 'Rins', ja: '腎臓', d: 'Rins e a região renal, nas costas.', kw: 'rins|rim|rena(?:l|is)' },
  { id: 'lombar', g: 'tronco_c', pt: 'Lombar e quadril', ja: '腰', d: 'Região lombar, cintura, quadril, sacro, cóccix, nádegas.',
    kw: 'lombar|cintura|quadril|quadris|sacro|cóccix|nádegas' },
  { id: 'anus', g: 'tronco_c', pt: 'Ânus', ja: '肛門', d: 'Ânus e reto.', kw: 'ânus|reto|anal' },

  { id: 'bracos', g: 'membros', pt: 'Braços e mãos', ja: '腕・手', d: 'Braço, cotovelo, pulso, mão, dedos.',
    kw: 'braços?|cotovelos?|pulsos?|mãos?|antebraços?' },
  { id: 'pernas', g: 'membros', pt: 'Pernas e joelhos', ja: '脚・膝', d: 'Coxa, joelho, perna, panturrilha.',
    kw: 'pernas?|coxas?|joelhos?|panturrilhas?|canelas?' },
  { id: 'pes', g: 'membros', pt: 'Pés', ja: '足', d: 'Tornozelo, pé, calcanhar, dedos.',
    kw: 'pés?|tornozelos?|calcanhar(?:es)?' },

  { id: 'calor', g: 'livre', pt: 'Onde houver calor ou dureza', ja: '熱のある所・固い所',
    d: 'O Ensinamento manda procurar: o local com febre, o mais quente, o mais duro, o que dói ao apertar.',
    kw: 'febre|calor|quentes?|nódulos?|dur[oa]s?|endurecid[oa]s?|caroços?' },
  { id: 'local', g: 'livre', pt: 'O próprio local afetado', ja: '患部',
    d: 'O Ensinamento indica o próprio local da queixa — onde dói, onde está o sofrimento.',
    kw: 'área afetada|local afetado|parte afetada|região afetada|onde dói|local da dor|local dolorido' },
  { id: 'corpo', g: 'livre', pt: 'O corpo todo', ja: '全身', d: 'O corpo inteiro.', kw: 'corpo todo|todo o corpo|corpo inteiro' },
];

// ---- 2. Áreas (categorias de condição) --------------------------------------
const CATS = [
  { id: 'geral', pt: 'Princípios gerais', ja: '総論' },
  { id: 'cabeca', pt: 'Cabeça e cérebro', ja: '頭・脳' },
  { id: 'mente', pt: 'Mente e nervos', ja: '精神・神経' },
  { id: 'olhos', pt: 'Olhos', ja: '眼' },
  { id: 'ouvido_nariz_garganta', pt: 'Ouvidos, nariz, garganta e fala', ja: '耳・鼻・咽喉・言語' },
  { id: 'boca', pt: 'Boca, dentes e face', ja: '口・歯・顔' },
  { id: 'respiratorio', pt: 'Pulmões e respiração', ja: '肺・呼吸器' },
  { id: 'coracao', pt: 'Coração e sangue', ja: '心臓・血液' },
  { id: 'digestivo', pt: 'Estômago, intestinos e fígado', ja: '胃腸・肝臓' },
  { id: 'urinario', pt: 'Rins, urina e inchaços', ja: '腎臓・泌尿・浮腫' },
  { id: 'mulher', pt: 'Saúde da mulher, gravidez e parto', ja: '婦人病・妊娠・出産' },
  { id: 'crianca', pt: 'Infância', ja: '小児' },
  { id: 'pele', pt: 'Pele, cabelo e tumores externos', ja: '皮膚・毛髪・腫物' },
  { id: 'movimento', pt: 'Ossos, articulações, nervos e paralisias', ja: '骨・関節・神経痛・麻痺' },
  { id: 'febre_infeccao', pt: 'Febres e doenças contagiosas', ja: '熱病・伝染病' },
  { id: 'tumor', pt: 'Câncer e tumores internos', ja: '癌・腫瘍' },
  { id: 'outros', pt: 'Outros', ja: 'その他' },
];

// ---- 3. Carrega a fonte curada ----------------------------------------------
const SRC = JSON.parse(readFileSync(join(ROOT, 'data', 'pontos_mapa.json'), 'utf8'));
// Número e título dos capítulos: site_data/section_map.js
const win = {};
new Function('window', readFileSync(join(ROOT, 'site_data', 'section_map.js'), 'utf8'))(win);
const CAPS = win.SECTION_MAP[VOL];
const isBase = (f) => /^JK(\d+|zyunzyo)\.html$/.test(f);
const caps = {};
const pontoIds = new Set(PONTOS.map((p) => p.id));
const catIds = new Set(CATS.map((c) => c.id));
const warn = [];

const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ---- 4. Condições: derivadas dos tópicos ------------------------------------
// Área da condição = a área mais frequente entre os tópicos em que ela é a
// PRIMEIRA condição (ou, na falta, entre todos), ignorando "geral".
// SRC.condCat permite forçar a área; SRC.condJa dá o nome japonês.
const condInfo = new Map();
for (const t of SRC.topicos) {
  (t.cond || []).forEach((name, idx) => {
    const o = condInfo.get(name) || { first: {}, any: {} };
    const bag = idx === 0 ? o.first : o.any;
    if (t.cat !== 'geral') bag[t.cat] = (bag[t.cat] || 0) + 1;
    condInfo.set(name, o);
  });
}
const top = (bag) => Object.entries(bag).sort((a, b) => b[1] - a[1])[0]?.[0];
const conds = [...condInfo.entries()].map(([pt, o]) => {
  const cat = (SRC.condCat && SRC.condCat[pt]) || top(o.first) || top(o.any) || 'outros';
  if (!catIds.has(cat)) warn.push(`condição "${pt}": área desconhecida "${cat}"`);
  const c = { id: slug(pt), pt, cat };
  const ja = SRC.condJa && SRC.condJa[pt];
  if (ja) c.ja = ja;
  return c;
}).sort((a, b) => a.pt.localeCompare(b.pt, 'pt'));
{
  const seen = new Map();
  conds.forEach((c) => {
    if (seen.has(c.id)) warn.push(`slug repetido: "${c.pt}" e "${seen.get(c.id)}"`);
    seen.set(c.id, c.pt);
  });
}
const condId = new Map(conds.map((c) => [c.pt, c.id]));

// ---- 5. Tópicos --------------------------------------------------------------
const seenKey = new Set();
const topicos = SRC.topicos.map((t) => {
  const k = `${t.f}#${t.i}`;
  if (seenKey.has(k)) warn.push(`tópico repetido: ${k}`);
  seenKey.add(k);
  if (!CAPS[t.f]) warn.push(`${k}: capítulo desconhecido`);
  else if (!isBase(t.f)) {
    const c = CAPS[t.f];
    caps[t.f] = { n: Number(c.n), pt: c.pt, ja: c.ja };
    if (!(t.pts || []).length) warn.push(`${k}: tópico de outro capítulo sem ponto (não deveria entrar)`);
  }
  if (!catIds.has(t.cat)) warn.push(`${k}: área desconhecida "${t.cat}"`);
  if (!t.t) warn.push(`${k}: sem título`);
  // pts: [ponto, principal] ou [ponto, principal, [condições a que o ponto se refere]]
  // (o 3º item só existe quando o ponto NÃO vale para todas as condições do tópico).
  const p = (t.pts || []).map(([pid, main, para]) => {
    if (!pontoIds.has(pid)) warn.push(`${k}: ponto desconhecido "${pid}"`);
    const e = [pid, main ? 1 : 0];
    if (Array.isArray(para)) {
      e.push(para.map((n) => {
        const ix = (t.cond || []).indexOf(n);
        if (ix < 0) warn.push(`${k}: ponto "${pid}" ligado a condição fora do tópico: "${n}"`);
        return ix;
      }));
    }
    return e;
  });
  const out = { f: t.f, i: t.i, t: t.t, tj: t.tj || '', k: t.tipo === 'caso' ? 'c' : 'e', cat: t.cat,
    c: (t.cond || []).map((n) => condId.get(n)), p };
  if (!isBase(t.f)) out.x = 1;
  if (t.a) out.a = t.a;
  if (t.esp) out.e = 1;
  if (t.med) out.m = 1;
  return out;
});

// ---- 6. Saída ----------------------------------------------------------------
const data = { vol: VOL, caps, pontos: PONTOS, cats: CATS, conds, topicos };
const out = `// GERADO por scripts/build_pontos_mapa.mjs — NÃO editar à mão.
// Mapa dos Pontos Vitais do Johrei (mioshiec2): ${topicos.filter((t) => !t.x).length} tópicos dos nº 72–98 + ${topicos.filter((t) => t.x).length} de outros capítulos,
// ${conds.length} condições, ${PONTOS.length} pontos. Fonte: data/pontos_mapa.json.
window.PONTOS_MAPA = ${JSON.stringify(data)};
`;
writeFileSync(join(ROOT, 'site_data', 'pontos_mapa.js'), out);

console.log(`✅ site_data/pontos_mapa.js — ${topicos.length} tópicos, ${conds.length} condições, ${PONTOS.length} pontos`);
const semPonto = topicos.filter((t) => !t.p.length).length;
const semCond = topicos.filter((t) => !t.c.length).length;
console.log(`   sem ponto indicado: ${semPonto} · sem condição (princípio geral): ${semCond}`);
if (warn.length) { console.log(`⚠️  ${warn.length} avisos:`); warn.forEach((w) => console.log('   - ' + w)); process.exitCode = 1; }
