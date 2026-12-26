// ============================================================
// conferencia-perguntar — o Claude responde a uma pergunta feita na
// conferência da tradução do Mioshie Zenshu (tabelas conf_*, ARCHITECTURE 3.5).
//
// Quem pode chamar: só quem está em conf_membros (não tem relação com ser
// admin do Caminho). Cada chamada gasta crédito da API da Anthropic.
//
// O que faz: lê a pergunta em conf_perguntas, manda ao Claude junto com o
// trecho que a página enviou (os textos dos ensinamentos não ficam neste
// projeto) e grava a resposta na própria linha, marcada como automática
// (auto = true, modelo, respondido_por nulo). Só grava se a pergunta ainda
// está sem resposta. As telas recebem a resposta pelo Realtime.
// O custo de cada chamada vai para conf_gastos (só números).
//
// Vars de ambiente (supabase secrets set ...):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  (auto)
//   ANTHROPIC_API_KEY                        (a mesma da claude-review)
//
// Pedido: POST { sala, id, contexto }   sala = conf_perguntas.obra
// Resposta: recusas vêm como JSON { error } com o código HTTP. Aceito o
// pedido, vem uma linha JSON por evento: { t: 'ping' } enquanto o Claude
// pensa (sem isso a plataforma corta a conexão parada em 150 s) e, no fim,
// { t: 'done', pergunta } (a linha gravada) ou { t: 'error', error }.
// ============================================================

import { serve } from 'https://deno.land/std@0.192.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk@1.23.0';
import { COLUNAS, Falha, LIMITE, conclui, prepara } from './perguntar.mjs';

// A conferência é aberta de uma cópia local do Zenshu (localhost, a rede de casa, o servidor offline),
// então a origem não é conhecida de antemão. Quem protege a função é o login: sem o token de um membro
// não há resposta, e outro site não tem como obter esse token.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function mensagem(e: unknown): string {
  if (e instanceof Falha) return e.message;
  if (e instanceof Anthropic.AuthenticationError) return 'A chave da API foi recusada.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'A chave da API não tem permissão para esta chamada.';
  if (e instanceof Anthropic.RateLimitError) return 'Limite de uso da API atingido. Tente de novo daqui a pouco.';
  if (e instanceof Anthropic.BadRequestError) return `A API recusou o pedido: ${e.message}`;   // inclui crédito esgotado
  if (e instanceof Anthropic.APIConnectionError) return 'O servidor não conseguiu falar com a API. Tente de novo.';
  if (e instanceof Anthropic.APIError) return `Erro da API (${e.status ?? 'sem código'}): ${e.message}`;
  return (e as Error)?.message || 'Falha ao pedir a resposta.';
}

serve(async (req: Request) => {
  const json = (body: object, status: number) => new Response(JSON.stringify(body), {
    status, headers: { ...CORS, 'Content-Type': 'application/json' },
  });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Só POST' }, 405);

  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const token = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    if (!token) return json({ error: 'Unauthorized' }, 401);
    const { data: { user }, error: authError } = await db.auth.getUser(token);
    if (authError || !user) return json({ error: 'Token inválido' }, 401);

    if (Number(req.headers.get('content-length') || 0) > LIMITE) return json({ error: 'Pedido grande demais.' }, 413);
    const bruto = await req.text();
    if (new TextEncoder().encode(bruto).length > LIMITE) return json({ error: 'Pedido grande demais.' }, 413);
    let pedido: unknown;
    try { pedido = JSON.parse(bruto); } catch { return json({ error: 'JSON inválido.' }, 400); }

    const falha = (error: { message: string } | null) => { if (error) throw new Error(error.message); };
    const banco = {
      async membro(uid: string) {
        const { data, error } = await db.from('conf_membros').select('user_id').eq('user_id', uid).maybeSingle();
        falha(error);
        return !!data;
      },
      async pergunta(sala: string, id: string) {
        const { data, error } = await db.from('conf_perguntas').select(COLUNAS).eq('obra', sala).eq('id', id).maybeSingle();
        falha(error);
        return data;
      },
      // `resposta is null`: quem respondeu à mão enquanto o Claude pensava não é sobrescrito
      async grava(sala: string, id: string, campos: object) {
        const { data, error } = await db.from('conf_perguntas').update(campos)
          .eq('obra', sala).eq('id', id).is('resposta', null).select(COLUNAS).maybeSingle();
        falha(error);
        return data;
      },
      async gasta(linha: object) {
        const { error } = await db.from('conf_gastos').insert(linha);
        falha(error);
      },
    };

    const p = await prepara(banco, user.id, pedido);
    if (p.erro) return json({ error: p.erro }, p.status);
    if (p.pronta) return json({ t: 'done', pergunta: p.linha, pronta: true }, 200);

    const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
    if (!apiKey) return json({ error: 'ANTHROPIC_API_KEY não configurada no servidor' }, 500);

    const enc = new TextEncoder();
    let open = true;
    const body = new ReadableStream({
      start(ctl) {
        const work = run(ctl);
        // Se a pessoa fechar a página, a resposta (já paga) é gravada mesmo assim.
        (globalThis as any).EdgeRuntime?.waitUntil?.(work);
        return work;
      },
      cancel() { open = false; },
    });
    async function run(ctl: ReadableStreamDefaultController) {
      const send = (o: object) => { if (open) try { ctl.enqueue(enc.encode(JSON.stringify(o) + '\n')); } catch { open = false; } };
      send({ t: 'ping' });
      const beat = setInterval(() => send({ t: 'ping' }), 10_000);
      try {
        const r = await conclui(banco, new Anthropic({ apiKey }), p);
        // Só números: nem a pergunta nem a resposta vão para o registro
        console.log('[conferencia-perguntar]', p.sala, r.modelo, JSON.stringify(r.usage), r.descartada ? 'descartada (já havia resposta)' : 'gravada');
        send({ t: 'done', pergunta: r.linha });
      } catch (e) {
        console.error('[conferencia-perguntar]', e);
        send({ t: 'error', error: mensagem(e) });
      } finally {
        clearInterval(beat);
        if (open) try { ctl.close(); } catch { /* já fechado */ }
      }
    }
    return new Response(body, { headers: { ...CORS, 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[conferencia-perguntar]', e);
    return json({ error: (e as Error).message }, 500);
  }
});
