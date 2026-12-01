-- Template and paper usage for the admin page (平台管理 → 模板与论文). Additive
-- and idempotent; re-run the whole file in the Supabase SQL editor after
-- changes. Needs admin_projects_rls.sql (public.admins) to have been run.
--
-- 1) public.library_usage_daily: one counter per UTC day × item × action.
--    Nothing personal is stored (no user id, IP, user agent or cookie id).
--    Actions:
--      template: preview (opened the preview), download (opened the download
--                dialog), use (opened "start from this template" in Studio)
--      paper:    open (clicked through to the paper), template (clicked its
--                linked template on /papers)
--    The browser counts each item × action once per tab session, and clicks
--    by platform admins are not counted.
-- 2) public.record_library_event(kind, item_id, action): called by public
--    pages (anon or signed in). Unknown items are ignored.
-- 3) public.get_library_usage(days): admin-only JSON with every template and
--    every paper that has any activity. Projects created from a template come
--    from projects.template_id, so that column has history from before this
--    file was run; the clicks start when this file is run.

CREATE TABLE IF NOT EXISTS public.library_usage_daily (
  day     DATE NOT NULL,
  kind    TEXT NOT NULL CHECK (kind IN ('template', 'paper')),
  item_id TEXT NOT NULL,
  action  TEXT NOT NULL,
  n       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, item_id, action)
);

CREATE INDEX IF NOT EXISTS library_usage_daily_item_idx
  ON public.library_usage_daily (kind, item_id);

-- No policies: only the SECURITY DEFINER functions below touch the table.
ALTER TABLE public.library_usage_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.library_usage_daily FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_library_event(p_kind TEXT, p_item TEXT, p_action TEXT)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_item IS NULL OR length(p_item) = 0 OR length(p_item) > 200 THEN RETURN; END IF;
  IF NOT ((p_kind = 'template' AND p_action IN ('preview', 'download', 'use'))
       OR (p_kind = 'paper' AND p_action IN ('open', 'template'))) THEN
    RETURN;
  END IF;
  -- The team's own clicks would drown real use while the numbers are small.
  IF auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = auth.uid()) THEN
    RETURN;
  END IF;
  IF p_kind = 'template' AND NOT EXISTS (SELECT 1 FROM public.templates t WHERE t.id = p_item) THEN
    RETURN;
  END IF;
  IF p_kind = 'paper' AND NOT EXISTS (SELECT 1 FROM public.research_papers r WHERE r.id::text = p_item) THEN
    RETURN;
  END IF;

  INSERT INTO public.library_usage_daily AS u (day, kind, item_id, action, n)
  VALUES ((now() AT TIME ZONE 'utc')::date, p_kind, p_item, p_action, 1)
  ON CONFLICT (day, kind, item_id, action) DO UPDATE SET n = u.n + 1;
END;
$$;

REVOKE ALL ON FUNCTION public.record_library_event(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_library_event(TEXT, TEXT, TEXT) TO anon, authenticated;

-- p_days NULL = all time, otherwise the last p_days UTC days (today included).
-- { generated_at, days, clicks_since,
--   templates: [{ id, name, preview, download, use, projects, responses }],
--   papers:    [{ id, title, year, template_id, doi, paper_url, open, template }] }
-- projects = projects created from the template by non-admins (in the period);
-- responses = real responses received in the period by any non-admin project
-- made from the template (test runs excluded). Templates are all listed; papers only when clicked.
CREATE OR REPLACE FUNCTION public.get_library_usage(p_days INTEGER DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from   DATE := CASE WHEN p_days IS NULL THEN NULL
                        ELSE (now() AT TIME ZONE 'utc')::date - (GREATEST(p_days, 1) - 1) END;
  v_result JSONB;
BEGIN
  IF NOT COALESCE(public.is_platform_admin(), FALSE) THEN
    RAISE EXCEPTION 'platform admins only' USING ERRCODE = '42501';
  END IF;

  WITH
  ev AS (
    SELECT kind, item_id, action, SUM(n)::INTEGER AS n
    FROM public.library_usage_daily
    WHERE v_from IS NULL OR day >= v_from
    GROUP BY kind, item_id, action
  ),
  tp AS (
    SELECT p.id, p.template_id, (p.created_at AT TIME ZONE 'utc')::date AS d
    FROM public.projects p
    WHERE p.template_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = p.user_id)
  ),
  tp_resp AS (
    SELECT tp.template_id, COUNT(r.*)::INTEGER AS n
    FROM tp
    JOIN public.survey_responses r ON r.project_id = tp.id
    WHERE COALESCE((r.survey_metadata->>'researcher_mode')::BOOLEAN, FALSE) = FALSE
      AND (v_from IS NULL OR (r.created_at AT TIME ZONE 'utc')::date >= v_from)
    GROUP BY tp.template_id
  ),
  tp_count AS (
    SELECT template_id, COUNT(*)::INTEGER AS n FROM tp
    WHERE v_from IS NULL OR d >= v_from
    GROUP BY template_id
  ),
  t_rows AS (
    SELECT t.id, t.name,
      COALESCE((SELECT n FROM ev WHERE kind = 'template' AND item_id = t.id AND action = 'preview'), 0) AS preview,
      COALESCE((SELECT n FROM ev WHERE kind = 'template' AND item_id = t.id AND action = 'download'), 0) AS download,
      COALESCE((SELECT n FROM ev WHERE kind = 'template' AND item_id = t.id AND action = 'use'), 0) AS use,
      COALESCE((SELECT n FROM tp_count c WHERE c.template_id = t.id), 0) AS projects,
      COALESCE((SELECT n FROM tp_resp x WHERE x.template_id = t.id), 0) AS responses
    FROM public.templates t
  ),
  p_ids AS (SELECT DISTINCT item_id FROM ev WHERE kind = 'paper'),
  p_rows AS (
    SELECT r.id::text AS id, r.title, r.year, r.template_id, r.doi, r.paper_url,
      COALESCE((SELECT n FROM ev WHERE kind = 'paper' AND item_id = r.id::text AND action = 'open'), 0) AS open,
      COALESCE((SELECT n FROM ev WHERE kind = 'paper' AND item_id = r.id::text AND action = 'template'), 0) AS template
    FROM public.research_papers r
    JOIN p_ids ON p_ids.item_id = r.id::text
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'days', p_days,
    'clicks_since', (SELECT MIN(day) FROM public.library_usage_daily),
    'templates', COALESCE((SELECT jsonb_agg(to_jsonb(t_rows) ORDER BY projects DESC, preview DESC, id) FROM t_rows), '[]'::jsonb),
    'papers', COALESCE((SELECT jsonb_agg(to_jsonb(p_rows) ORDER BY open DESC, template DESC, id) FROM p_rows), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_library_usage(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_library_usage(INTEGER) TO authenticated;
