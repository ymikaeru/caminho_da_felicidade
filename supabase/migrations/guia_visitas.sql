-- ==============================================================================
-- guia_visitas — uma linha por visita ao Guia do Johrei, guardada sem prazo.
--
-- Por quê: site_events_retention() apaga os eventos com mais de 90 dias e só
-- guarda totais por dia. Sem este resumo, o comportamento no site antigo (antes
-- de 16/12/2026) desaparece aos poucos e não há como comparar com o novo.
--
-- Alimenta a aba "Antes e depois" do admin (js/admin/tabs/guia-antes-depois.js).
-- Anônimo: guarda o mesmo anon_id aleatório de site_events; sem nome, e-mail ou IP.
--
-- Execute no SQL Editor do Supabase Dashboard. Idempotente; não apaga nada.
-- Depende de: public.site_events e public.is_admin().
-- ==============================================================================

-- 1. Tabela --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.guia_visitas (
  session_id    uuid        PRIMARY KEY,
  anon_id       uuid        NOT NULL,
  inicio        timestamptz NOT NULL,
  fim           timestamptz NOT NULL,
  segundos      int         NOT NULL DEFAULT 0,          -- tempo com a página visível
  textos        jsonb       NOT NULL DEFAULT '[]'::jsonb, -- [{"s": slug, "t": segundos}] na ordem de abertura
  secoes        text[]      NOT NULL DEFAULT '{}',       -- seções que a pessoa ESCOLHEU
  condicoes     text[]      NOT NULL DEFAULT '{}',       -- condições consultadas (mapa / Início)
  orientacoes   boolean     NOT NULL DEFAULT false       -- abriu ou ouviu Culto / Dirigente
);

CREATE INDEX IF NOT EXISTS guia_visitas_inicio_idx ON public.guia_visitas (inicio);

ALTER TABLE public.guia_visitas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.guia_visitas FROM anon, authenticated;
GRANT SELECT ON public.guia_visitas TO authenticated;

DROP POLICY IF EXISTS "Admins can read guia_visitas" ON public.guia_visitas;
CREATE POLICY "Admins can read guia_visitas"
  ON public.guia_visitas FOR SELECT TO authenticated
  USING (public.is_admin());

-- 2. Resumo dos eventos --------------------------------------------------------
-- p_dias: refaz as visitas com algum evento nos últimos N dias (NULL = todas).
-- Ordem por id, não por created_at: o site envia os eventos em lotes, e todos os
-- de um lote recebem a mesma hora.
CREATE OR REPLACE FUNCTION public.guia_visitas_atualizar(p_dias int DEFAULT 3)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
  conds AS (
    SELECT session_id, array_agg(c ORDER BY primeiro) AS lista
    FROM (SELECT session_id, props->>'condicao' AS c, min(id) AS primeiro FROM ev
          WHERE event_type = 'cta' AND props->>'label' = 'focal_point'
            AND props->>'condicao' IS NOT NULL
          GROUP BY 1, 2) s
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
$$;
REVOKE ALL ON FUNCTION public.guia_visitas_atualizar(int) FROM PUBLIC, anon, authenticated;

-- 3. Atualização pedida pelo admin ao abrir a aba ------------------------------
CREATE OR REPLACE FUNCTION public.admin_guia_visitas_atualizar()
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  RETURN public.guia_visitas_atualizar(3);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_guia_visitas_atualizar() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_guia_visitas_atualizar() TO authenticated;

-- 4. Todo dia às 03:10 UTC, antes da retenção (03:30) --------------------------
DO $outer$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'guia_visitas') THEN
      PERFORM cron.unschedule('guia_visitas');
    END IF;
    PERFORM cron.schedule('guia_visitas', '10 3 * * *',
      $cron$ SELECT public.guia_visitas_atualizar(3); $cron$);
  ELSE
    RAISE NOTICE 'pg_cron não habilitado: o resumo só será atualizado ao abrir a aba no admin.';
  END IF;
END
$outer$;

-- 5. Primeira carga: tudo o que ainda existe (inclui o site antigo) ------------
SELECT public.guia_visitas_atualizar(NULL);

-- Conferência (aparece no resultado):
SELECT count(*) AS visitas_guardadas, min(inicio) AS desde, max(inicio) AS ate
FROM public.guia_visitas;
