-- Which steps of the road each researcher has reached, for 平台管理 → 平台增长 →
-- "走到哪一步". Additive and idempotent: paste the whole file into the Supabase
-- SQL editor and run it; re-running is safe.
-- Prerequisite: public.is_platform_admin() and public.admins (admin_projects_rls.sql),
-- public.ai_runs (ai_runtime.sql), public.project_config_versions (agent_mcp_platform.sql).
--
-- ('guest_keep' = signed up after trying the AI without an account, see
-- guest_ai_stats.sql.)
-- 1) public.user_steps: ONE row per account per step (seven steps at most per
--    account): the first time, the last time and on how many days. No content,
--    no project, no page address. The table stays tiny and a write is one
--    primary-key upsert, so recording cannot slow anything down.
-- 2) public.record_user_step(step): what the browser calls in the background,
--    at most once a day per step (src/lib/userSteps.js). Signed-in users only;
--    an unknown step does nothing.
-- 3) A one-time fill from what the platform already knows (AI runs, published
--    versions), so accounts from before today are not all blank.
-- 4) public.get_user_steps(): one JSON for the admin page. Platform admins only.

CREATE TABLE IF NOT EXISTS public.user_steps (
  user_id  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  step     TEXT NOT NULL,
  first_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  days     INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, step)
);

-- (Re)added by name so an older copy of the table is upgraded.
ALTER TABLE public.user_steps DROP CONSTRAINT IF EXISTS user_steps_step_check;
ALTER TABLE public.user_steps ADD CONSTRAINT user_steps_step_check
  CHECK (step IN ('open', 'ai_message', 'upload', 'test_fill', 'publish', 'results_view', 'export', 'guest_keep'));

-- No policies: only the two functions below touch it.
ALTER TABLE public.user_steps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_steps FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_user_step(p_step TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.user_steps (user_id, step)
  SELECT auth.uid(), p_step
  WHERE auth.uid() IS NOT NULL
    AND p_step IN ('open', 'ai_message', 'upload', 'test_fill', 'publish', 'results_view', 'export', 'guest_keep')
  ON CONFLICT (user_id, step) DO UPDATE
    SET days = public.user_steps.days
          + CASE WHEN (public.user_steps.last_at AT TIME ZONE 'utc')::date < (now() AT TIME ZONE 'utc')::date THEN 1 ELSE 0 END,
        last_at = now();
$$;

REVOKE ALL ON FUNCTION public.record_user_step(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_user_step(TEXT) TO authenticated;

-- Fill from what is already recorded elsewhere. An earlier first time wins;
-- rows the browser has written since are otherwise left alone.
INSERT INTO public.user_steps (user_id, step, first_at, last_at, days)
SELECT r.user_id, 'ai_message', MIN(r.created_at), MAX(r.created_at),
  COUNT(DISTINCT (r.created_at AT TIME ZONE 'utc')::date)
FROM public.ai_runs r
GROUP BY r.user_id
ON CONFLICT (user_id, step) DO UPDATE
  SET first_at = LEAST(public.user_steps.first_at, EXCLUDED.first_at);

INSERT INTO public.user_steps (user_id, step, first_at, last_at, days)
SELECT v.published_by, 'publish', MIN(v.published_at), MAX(v.published_at),
  COUNT(DISTINCT (v.published_at AT TIME ZONE 'utc')::date)
FROM public.project_config_versions v
WHERE v.published_by IS NOT NULL
  AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v.published_by)
GROUP BY v.published_by
ON CONFLICT (user_id, step) DO UPDATE
  SET first_at = LEAST(public.user_steps.first_at, EXCLUDED.first_at);

-- The admin page: the last 12 sign-up weeks (Monday to Sunday, UTC) and the 40
-- newest accounts. Platform admins' own accounts are left out of both.
-- "project" and "responses" are read from the projects and responses
-- themselves, so they are also right for accounts that work through an AI app.
CREATE OR REPLACE FUNCTION public.get_user_steps()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_this  DATE := date_trunc('week', now() AT TIME ZONE 'utc')::date;
  v_first DATE := (date_trunc('week', now() AT TIME ZONE 'utc') - INTERVAL '11 weeks')::date;
  v_result JSONB;
BEGIN
  IF NOT COALESCE(public.is_platform_admin(), FALSE) THEN
    RAISE EXCEPTION 'platform admins only' USING ERRCODE = '42501';
  END IF;

  WITH
  usr AS (
    SELECT u.id, u.email, u.created_at,
      date_trunc('week', u.created_at AT TIME ZONE 'utc')::date AS wk
    FROM auth.users u
    WHERE NOT EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = u.id)
  ),
  cohort AS (SELECT * FROM usr WHERE wk >= v_first),
  listed AS (SELECT * FROM usr ORDER BY created_at DESC LIMIT 40),
  scope AS (SELECT id FROM cohort UNION SELECT id FROM listed),
  facts AS (
    SELECT s.id,
      (SELECT jsonb_object_agg(t.step, to_char(t.first_at AT TIME ZONE 'utc', 'YYYY-MM-DD'))
        FROM public.user_steps t WHERE t.user_id = s.id) AS steps,
      (SELECT MAX(t.last_at) FROM public.user_steps t WHERE t.user_id = s.id) AS last_at,
      EXISTS (SELECT 1 FROM public.projects p WHERE p.user_id = s.id) AS has_project,
      EXISTS (
        SELECT 1 FROM public.projects p
        JOIN public.survey_responses r ON r.project_id = p.id
        WHERE p.user_id = s.id
          AND COALESCE((r.survey_metadata->>'researcher_mode')::BOOLEAN, FALSE) = FALSE
          AND COALESCE((r.survey_metadata->>'practice_mode')::BOOLEAN, FALSE) = FALSE
      ) AS has_responses
    FROM scope s
  ),
  weeks AS (SELECT generate_series(v_first, v_this, INTERVAL '1 week')::date AS d)
  SELECT jsonb_build_object(
    'generated_at', now(),
    -- 'open' is never filled from older data, so its first row is the day recording began.
    'since', (SELECT to_char(MIN(first_at) AT TIME ZONE 'utc', 'YYYY-MM-DD') FROM public.user_steps WHERE step = 'open'),
    'weeks', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'week', to_char(w.d, 'YYYY-MM-DD'),
        'signups', (SELECT COUNT(*) FROM cohort c WHERE c.wk = w.d),
        'project', (SELECT COUNT(*) FROM cohort c JOIN facts f ON f.id = c.id WHERE c.wk = w.d AND f.has_project),
        'responses', (SELECT COUNT(*) FROM cohort c JOIN facts f ON f.id = c.id WHERE c.wk = w.d AND f.has_responses),
        'steps', (
          SELECT COALESCE(jsonb_object_agg(x.step, x.n), '{}'::jsonb)
          FROM (
            SELECT t.step, COUNT(*) AS n
            FROM cohort c JOIN public.user_steps t ON t.user_id = c.id
            WHERE c.wk = w.d
            GROUP BY t.step
          ) x
        )
      ) ORDER BY w.d DESC), '[]'::jsonb)
      FROM weeks w
    ),
    'accounts', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'email', l.email,
        'signed_up', to_char(l.created_at AT TIME ZONE 'utc', 'YYYY-MM-DD'),
        'steps', COALESCE(f.steps, '{}'::jsonb),
        'last_at', to_char(f.last_at AT TIME ZONE 'utc', 'YYYY-MM-DD'),
        'project', f.has_project,
        'responses', f.has_responses
      ) ORDER BY l.created_at DESC), '[]'::jsonb)
      FROM listed l JOIN facts f ON f.id = l.id
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_steps() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_steps() TO authenticated;
