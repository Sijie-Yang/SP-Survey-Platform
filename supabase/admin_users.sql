-- 平台管理 → 用户: one row per account (user info) and what the churn panel needs.
-- Idempotent: paste the whole file into the Supabase SQL editor and run it;
-- re-running is safe. It adds one small table (the admin's own follow-up notes)
-- and two admin-only functions. Nothing of the users' own data is changed.
-- Prerequisite: public.is_platform_admin() and public.admins
-- (admin_projects_rls.sql), public.user_steps (user_steps.sql),
-- public.ai_runs (ai_runtime.sql), public.project_config_versions.
--
-- public.get_admin_users(): every account except platform admins, with
--   - sign-up time, last sign-in, the steps it reached (user_steps),
--   - its projects (count, published, real responses, newest response),
--   - its AI runs (count, newest),
--   - last_active = the newest of: sign-in, a recorded step, a change to one
--     of its projects, an AI run, a real response to one of its projects.
--   - up to 20 of its projects (newest change first) for the detail row.
--   - the admin's follow-up record (last contact, stage then, paper progress,
--     muted, note, last 30 contacts), see 3) below.
-- "Real" responses leave out test fills (practice_mode) and the researcher's
-- own previews (researcher_mode), the same rule as get_user_steps().
-- Platform admins only. Loaded only when the 用户 tab is opened.

-- 1) The admin's follow-up record, one row per account. Only admins read or
--    write it, through the two functions below (RLS on, no policies).
CREATE TABLE IF NOT EXISTS public.admin_user_followups (
  user_id         UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  contacted_at    TIMESTAMPTZ,
  contacted_stage TEXT,
  paper_status    TEXT NOT NULL DEFAULT 'none'
    CHECK (paper_status IN ('none', 'writing', 'submitted', 'published', 'closed')),
  muted           BOOLEAN NOT NULL DEFAULT FALSE,
  note            TEXT NOT NULL DEFAULT '',
  log             JSONB NOT NULL DEFAULT '[]'::JSONB,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- internal = one of our own accounts (test sign-ups, the team): left out of
-- every list and count on the 用户 tab unless the admin asks to see them.
ALTER TABLE public.admin_user_followups ADD COLUMN IF NOT EXISTS internal BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.admin_user_followups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_user_followups FROM PUBLIC, anon, authenticated;

-- 2) public.get_admin_users(): what the 用户 tab shows.
CREATE OR REPLACE FUNCTION public.get_admin_users()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF NOT COALESCE(public.is_platform_admin(), FALSE) THEN
    RAISE EXCEPTION 'platform admins only' USING ERRCODE = '42501';
  END IF;

  WITH
  usr AS (
    SELECT u.id, u.email, u.created_at, u.last_sign_in_at
    FROM auth.users u
    WHERE NOT EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = u.id)
  ),
  prj AS (
    SELECT p.id, p.user_id, p.name, p.created_at, p.updated_at,
      EXISTS (SELECT 1 FROM public.project_config_versions v WHERE v.project_id = p.id) AS published
    FROM public.projects p
    JOIN usr ON usr.id = p.user_id
  ),
  resp AS (
    SELECT r.project_id, COUNT(*) AS n, MAX(r.created_at) AS last_at
    FROM public.survey_responses r
    JOIN prj ON prj.id = r.project_id
    WHERE COALESCE((r.survey_metadata->>'researcher_mode')::BOOLEAN, FALSE) = FALSE
      AND COALESCE((r.survey_metadata->>'practice_mode')::BOOLEAN, FALSE) = FALSE
    GROUP BY r.project_id
  ),
  prj_full AS (
    SELECT prj.*, COALESCE(resp.n, 0) AS responses, resp.last_at AS last_response
    FROM prj LEFT JOIN resp ON resp.project_id = prj.id
  ),
  by_user AS (
    SELECT user_id,
      COUNT(*) AS projects,
      COUNT(*) FILTER (WHERE published) AS published,
      SUM(responses) AS responses,
      MAX(last_response) AS last_response,
      MAX(updated_at) AS last_project_change
    FROM prj_full GROUP BY user_id
  ),
  ai AS (
    SELECT r.user_id, COUNT(*) AS runs, MAX(r.created_at) AS last_at
    FROM public.ai_runs r
    JOIN usr ON usr.id = r.user_id
    GROUP BY r.user_id
  ),
  steps AS (
    SELECT t.user_id,
      jsonb_object_agg(t.step, to_char(t.first_at AT TIME ZONE 'utc', 'YYYY-MM-DD')) AS first,
      MAX(t.last_at) AS last_at
    FROM public.user_steps t
    JOIN usr ON usr.id = t.user_id
    GROUP BY t.user_id
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'since', (SELECT to_char(MIN(first_at) AT TIME ZONE 'utc', 'YYYY-MM-DD') FROM public.user_steps WHERE step = 'open'),
    'users', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', u.id,
        'email', u.email,
        'signed_up', u.created_at,
        'last_sign_in', u.last_sign_in_at,
        'last_active', GREATEST(u.created_at, u.last_sign_in_at, s.last_at, b.last_project_change, ai.last_at, b.last_response),
        'steps', COALESCE(s.first, '{}'::JSONB),
        'projects', COALESCE(b.projects, 0),
        'published', COALESCE(b.published, 0),
        'responses', COALESCE(b.responses, 0),
        'last_response', b.last_response,
        'ai_runs', COALESCE(ai.runs, 0),
        'last_ai', ai.last_at,
        'followup', CASE WHEN f.user_id IS NULL THEN NULL ELSE jsonb_build_object(
          'contacted_at', f.contacted_at, 'contacted_stage', f.contacted_stage,
          'paper_status', f.paper_status, 'muted', f.muted, 'internal', f.internal, 'note', f.note, 'log', f.log) END,
        'project_list', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', x.id, 'name', x.name, 'created_at', x.created_at, 'updated_at', x.updated_at,
            'published', x.published, 'responses', x.responses, 'last_response', x.last_response
          ) ORDER BY x.updated_at DESC NULLS LAST)
          FROM (
            SELECT * FROM prj_full pf WHERE pf.user_id = u.id
            ORDER BY pf.updated_at DESC NULLS LAST LIMIT 20
          ) x
        ), '[]'::JSONB)
      ) ORDER BY u.created_at DESC)
      FROM usr u
      LEFT JOIN by_user b ON b.user_id = u.id
      LEFT JOIN ai ON ai.user_id = u.id
      LEFT JOIN steps s ON s.user_id = u.id
      LEFT JOIN public.admin_user_followups f ON f.user_id = u.id
    ), '[]'::JSONB)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_users() TO authenticated;

-- 3) public.set_user_followup(user, action, value): what the admin's buttons call.
--   'contacted' value = the stage key at that moment → contacted_at = now, adds to log
--   'paper'     value = none | writing | submitted | published | closed
--   'mute'      value = 'true' | 'false'
--   'internal'  value = 'true' | 'false' (our own / test account)
--   'note'      value = free text (at most 2000 characters)
-- Returns the record. Platform admins only.
CREATE OR REPLACE FUNCTION public.set_user_followup(p_user_id UUID, p_action TEXT, p_value TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.admin_user_followups;
BEGIN
  IF NOT COALESCE(public.is_platform_admin(), FALSE) THEN
    RAISE EXCEPTION 'platform admins only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id) THEN
    RAISE EXCEPTION 'no such account' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.admin_user_followups (user_id) VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  IF p_action = 'contacted' THEN
    UPDATE public.admin_user_followups
      SET contacted_at = now(), contacted_stage = left(COALESCE(p_value, ''), 40),
          log = (jsonb_build_array(jsonb_build_object('at', now(), 'stage', left(COALESCE(p_value, ''), 40)))
                 || COALESCE((SELECT jsonb_agg(e) FROM (SELECT e FROM jsonb_array_elements(log) e LIMIT 29) x), '[]'::JSONB)),
          updated_at = now()
      WHERE user_id = p_user_id;
  ELSIF p_action = 'paper' THEN
    IF p_value NOT IN ('none', 'writing', 'submitted', 'published', 'closed') THEN
      RAISE EXCEPTION 'unknown paper status' USING ERRCODE = '22023';
    END IF;
    UPDATE public.admin_user_followups SET paper_status = p_value, updated_at = now() WHERE user_id = p_user_id;
  ELSIF p_action = 'mute' THEN
    UPDATE public.admin_user_followups SET muted = (p_value = 'true'), updated_at = now() WHERE user_id = p_user_id;
  ELSIF p_action = 'internal' THEN
    UPDATE public.admin_user_followups SET internal = (p_value = 'true'), updated_at = now() WHERE user_id = p_user_id;
  ELSIF p_action = 'note' THEN
    UPDATE public.admin_user_followups SET note = left(COALESCE(p_value, ''), 2000), updated_at = now() WHERE user_id = p_user_id;
  ELSE
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row FROM public.admin_user_followups WHERE user_id = p_user_id;
  RETURN jsonb_build_object(
    'contacted_at', v_row.contacted_at, 'contacted_stage', v_row.contacted_stage,
    'paper_status', v_row.paper_status, 'muted', v_row.muted, 'internal', v_row.internal, 'note', v_row.note, 'log', v_row.log);
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_followup(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_followup(UUID, TEXT, TEXT) TO authenticated;
