-- ==============================================================================
-- Tira os robôs das estatísticas do Guia do Johrei
--
-- Por quê: robôs de busca (sobretudo o meta-webindexer, da Meta) abrem o site num
-- navegador de verdade e contavam como pessoas. Desde 16/12/2026 eram cerca de 300
-- "visitantes", em rajadas de 40 por dia, com zero segundo cada.
--
-- O que faz: move os eventos e as visitas de robôs para duas tabelas à parte
-- (site_events_robos e guia_visitas_robos). Não apaga nada e não mexe na landing.
-- Todas as telas do admin leem site_events e guia_visitas, então se corrigem juntas.
--
-- Os novos já não entram: js/analytics-tracker.js do guia_do_johrei usa a mesma regra.
-- Antes de 04/10/2026 o navegador de cada visita já não está guardado (retenção de
-- 90 dias), então robôs daquelas semanas ficam; eram uns 3 por semana.
--
-- Execute no SQL Editor do Supabase. Pode rodar de novo sem efeito.
-- Para desfazer, veja o fim do arquivo.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.site_events_robos  (LIKE public.site_events);
CREATE TABLE IF NOT EXISTS public.guia_visitas_robos (LIKE public.guia_visitas);

-- Ninguém lê nem grava pela API; só pelo SQL Editor.
ALTER TABLE public.site_events_robos  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guia_visitas_robos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_events_robos, public.guia_visitas_robos FROM anon, authenticated;

DO $mover$
DECLARE
  _robos uuid[];
BEGIN
  -- O navegador só vem no primeiro pageview de cada carregamento: marca a visita toda.
  SELECT coalesce(array_agg(DISTINCT session_id), '{}') INTO _robos
  FROM public.site_events
  WHERE site = 'johrei'
    AND props->>'user_agent' ~* '\+https?:|bot[/;-]|crawl|spider|headless|lighthouse';

  WITH movidos AS (
    DELETE FROM public.site_events WHERE site = 'johrei' AND session_id = ANY(_robos) RETURNING *
  )
  INSERT INTO public.site_events_robos SELECT * FROM movidos;

  WITH movidas AS (
    DELETE FROM public.guia_visitas WHERE session_id = ANY(_robos) RETURNING *
  )
  INSERT INTO public.guia_visitas_robos SELECT * FROM movidas;
END
$mover$;

-- Conferência (aparece no resultado):
SELECT (SELECT count(*) FROM public.guia_visitas_robos) AS visitas_de_robos_separadas,
       (SELECT count(*) FROM public.guia_visitas)       AS visitas_de_gente;

-- DESFAZER (tire os "--" e execute só estas linhas):
--   INSERT INTO public.site_events  SELECT * FROM public.site_events_robos;
--   INSERT INTO public.guia_visitas SELECT * FROM public.guia_visitas_robos;
--   DROP TABLE public.site_events_robos, public.guia_visitas_robos;
