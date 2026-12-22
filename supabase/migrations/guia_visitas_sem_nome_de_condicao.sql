-- ==============================================================================
-- guia_visitas sem o nome da condição consultada
--
-- Contexto (auditoria do Guia do Johrei, 12/2026, ID-19): o site deixou de
-- gravar o nome da condição junto do identificador do aparelho. O nome agora
-- só é somado, sem identificador, em public.guia_condicao_contagem
-- (guia_do_johrei: supabase/migrations/guia_condicao_contagem.sql).
--
-- Este arquivo:
--  1. Corrige guia_visitas_atualizar(): ela lia props->>'condicao' para saber
--     se a visita consultou pontos; sem o nome, toda visita nova ficaria como
--     "não consultou" na aba "Antes e depois". Passa a contar os eventos
--     focal_point e guarda só uma marca por consulta.
--  2. APAGA, sem volta, o nome da condição do que já estava guardado:
--     - em site_events: tira a chave 'condicao' de props (o evento fica);
--     - em guia_visitas: troca os nomes pela mesma marca (a visita fica, e
--       continua contando como "consultou").
--     Os totais por condição e por dia já estão em guia_condicao_contagem.
--  3. Refaz as visitas dos últimos 3 dias com a função nova.
--
-- Execute no SQL Editor do Supabase. Pode rodar de novo sem efeito.
-- ==============================================================================

-- 1. Função --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guia_visitas_atualizar(p_dias int DEFAULT 3)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  _n int;
BEGIN
  WITH alvo AS (
    SELECT DISTINCT session_id FROM site_events
    WHERE site = 'johrei'
      AND (p_dias IS NULL OR created_at >= now() - make_interval(days => p_dias))
  ),
  ev AS (
    SELECT e.id, e.session_id, e.anon_id, e.event_type, e.props, e.path, e.created_at,
           substring(e.path FROM '[?&]item=([^&#]+)') AS slug,
           -- cada carregamento da página manda um pageview com a chave 'referrer'
           count(*) FILTER (WHERE e.event_type = 'pageview' AND e.props ? 'referrer')
             OVER (PARTITION BY e.session_id ORDER BY e.id) AS carga
    FROM site_events e JOIN alvo USING (session_id)
    WHERE e.site = 'johrei'
  ),
  -- A primeira seção de cada carregamento é automática (Fundamentos no site
  -- antigo, Início no novo): ninguém a escolheu, então não conta.
  sec AS (
    SELECT session_id, id, props->>'tab' AS tab,
           row_number() OVER (PARTITION BY session_id, carga ORDER BY id) AS n
    FROM ev WHERE event_type = 'section' AND props->>'tab' IS NOT NULL
  ),
  secoes AS (
    SELECT session_id, array_agg(tab ORDER BY primeiro) AS lista
    FROM (SELECT session_id, tab, min(id) AS primeiro FROM sec
          WHERE n > 1 AND tab <> 'home' GROUP BY 1, 2) s
    GROUP BY 1
  ),
  textos AS (
    SELECT session_id, jsonb_agg(jsonb_build_object('s', slug, 't', seg) ORDER BY primeiro) AS lista
    FROM (
      SELECT session_id, slug,
             min(id) FILTER (WHERE event_type = 'pageview') AS primeiro,
             coalesce(sum((props->>'delta_seconds')::numeric)
                      FILTER (WHERE event_type = 'heartbeat'), 0)::int AS seg
      FROM ev WHERE slug IS NOT NULL GROUP BY 1, 2
    ) t
    WHERE primeiro IS NOT NULL
    GROUP BY 1
  ),
  -- Uma marca por consulta, SEM o nome da condição: o nome não é mais
  -- guardado junto de anon_id/session_id (ele é somado à parte, sem
  -- identificador, em guia_condicao_contagem). A aba só precisa saber SE a
  -- visita consultou pontos, e quantas vezes.
  conds AS (
    SELECT session_id, array_fill('consulta'::text, ARRAY[count(*)::int]) AS lista
    FROM ev
    WHERE event_type = 'cta' AND props->>'label' = 'focal_point'
    GROUP BY 1
  ),
  base AS (
    SELECT session_id,
           (array_agg(anon_id ORDER BY id))[1] AS anon_id,
           min(created_at) AS inicio,
           max(created_at) AS fim,
           coalesce(sum((props->>'delta_seconds')::numeric)
                    FILTER (WHERE event_type = 'heartbeat'), 0)::int AS segundos,
           bool_or(event_type IN ('audio_play', 'audio_pause', 'audio_ended', 'download_zip')
                   OR coalesce(path ~ '[?&]modal=culto-', false)
                   OR coalesce(event_type = 'cta' AND props->>'label' LIKE 'orientacao_dirigente%', false)
           ) AS orientacoes
    FROM ev GROUP BY 1
    HAVING bool_or(event_type = 'pageview')
  )
  INSERT INTO guia_visitas AS g
    (session_id, anon_id, inicio, fim, segundos, textos, secoes, condicoes, orientacoes)
  SELECT b.session_id, b.anon_id, b.inicio, b.fim, b.segundos,
         coalesce(t.lista, '[]'::jsonb), coalesce(s.lista, '{}'), coalesce(c.lista, '{}'),
         b.orientacoes
  FROM base b
  LEFT JOIN textos t USING (session_id)
  LEFT JOIN secoes s USING (session_id)
  LEFT JOIN conds  c USING (session_id)
  ON CONFLICT (session_id) DO UPDATE SET
    fim = EXCLUDED.fim, segundos = EXCLUDED.segundos, textos = EXCLUDED.textos,
    secoes = EXCLUDED.secoes, condicoes = EXCLUDED.condicoes, orientacoes = EXCLUDED.orientacoes
  -- Se a retenção já levou o começo da visita, o resumo guardado é o completo.
  WHERE EXCLUDED.inicio <= g.inicio;

  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END;
$fn$;
REVOKE ALL ON FUNCTION public.guia_visitas_atualizar(int) FROM PUBLIC, anon, authenticated;

COMMENT ON COLUMN public.guia_visitas.condicoes IS
  'Uma marca (consulta) por consulta de pontos na visita; nunca o nome da condicao.';

-- 2. Limpeza do que já estava guardado (permanente) ----------------------------
UPDATE public.site_events
   SET props = props - 'condicao'
 WHERE props ? 'condicao';

UPDATE public.guia_visitas
   SET condicoes = array_fill('consulta'::text, ARRAY[cardinality(condicoes)])
 WHERE cardinality(condicoes) > 0
   AND condicoes <> array_fill('consulta'::text, ARRAY[cardinality(condicoes)]);

-- 3. Refaz as visitas recentes -------------------------------------------------
SELECT public.guia_visitas_atualizar(3);
