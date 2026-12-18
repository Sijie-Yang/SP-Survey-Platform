-- 平台管理 → 平台增长 → "没登录就试用 AI": how many visitors who were not
-- signed in had the AI write or change a page on the homepage (/try), and how
-- many of them then signed up and took their page into Studio.
--
-- Additive and idempotent: paste the whole file into the Supabase SQL editor
-- and run it; re-running is safe. Prerequisites: guest_ai_trial.sql
-- (guest_ai_trials, claim_guest_ai), user_steps.sql (user_steps,
-- record_user_step), admin_projects_rls.sql (is_platform_admin).
--
-- 1) public.guest_ai_days: one row per UTC day: visitors and tries. The
--    per-visitor rows in guest_ai_trials are still deleted after a week (they
--    hold an IP hash); before that, claim_guest_ai now adds up each old day here.
--    A visitor is a hash of IP and day, so one person on two days counts twice.
--    The same row also counts how the day's tries ended: ok, failed, the seconds
--    visitors waited, and presses of Save / sign up (bump_guest_ai_day, called
--    by the Worker only). Numbers only: nothing a visitor wrote is kept.
-- 2) user_steps gets one more step, 'guest_keep': an account that signed up
--    after trying and took the page or description into Studio.
-- 3) public.get_guest_ai_stats(): one JSON for the admin page. Admins only.

CREATE TABLE IF NOT EXISTS public.guest_ai_days (
  day      DATE PRIMARY KEY,
  visitors INTEGER NOT NULL DEFAULT 0,
  tries    INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE public.guest_ai_days ADD COLUMN IF NOT EXISTS ok          INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.guest_ai_days ADD COLUMN IF NOT EXISTS failed      INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.guest_ai_days ADD COLUMN IF NOT EXISTS seconds     INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.guest_ai_days ADD COLUMN IF NOT EXISTS save_clicks INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.guest_ai_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.guest_ai_days FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.guest_ai_days TO service_role;

-- Same as guest_ai_trial.sql, plus: old days are added up before they are deleted.
CREATE OR REPLACE FUNCTION public.claim_guest_ai(p_ip_hash TEXT, p_per_visitor INTEGER, p_per_day INTEGER)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  today DATE := (now() AT TIME ZONE 'utc')::date;
  mine INTEGER;
  everyone INTEGER;
BEGIN
  -- One visitor's tries and the day's total are counted under one lock per day.
  PERFORM pg_advisory_xact_lock(hashtext('guest_ai_trials'), (today - DATE '2000-01-01'));
  SELECT COALESCE(SUM(tries), 0) INTO everyone FROM public.guest_ai_trials WHERE day = today;
  SELECT tries INTO mine FROM public.guest_ai_trials WHERE day = today AND ip_hash = p_ip_hash;
  mine := COALESCE(mine, 0);
  IF mine >= p_per_visitor THEN
    RETURN json_build_object('allowed', false, 'reason', 'visitor', 'used', mine);
  END IF;
  IF everyone >= p_per_day THEN
    RETURN json_build_object('allowed', false, 'reason', 'day', 'used', mine);
  END IF;
  INSERT INTO public.guest_ai_trials (day, ip_hash, tries)
  VALUES (today, p_ip_hash, 1)
  ON CONFLICT (day, ip_hash) DO UPDATE SET tries = guest_ai_trials.tries + 1, updated_at = now();
  -- Rows older than a week are not needed: keep only the day's totals.
  INSERT INTO public.guest_ai_days (day, visitors, tries)
  SELECT day, COUNT(*), SUM(tries) FROM public.guest_ai_trials WHERE day < today - 7 GROUP BY day
  ON CONFLICT (day) DO UPDATE SET visitors = EXCLUDED.visitors, tries = EXCLUDED.tries;
  DELETE FROM public.guest_ai_trials WHERE day < today - 7;
  RETURN json_build_object('allowed', true, 'used', mine + 1);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_guest_ai(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_guest_ai(TEXT, INTEGER, INTEGER) TO service_role;

-- One more for today: p_field is 'ok', 'failed' (with the seconds waited) or
-- 'save_click'. Anything else does nothing.
CREATE OR REPLACE FUNCTION public.bump_guest_ai_day(p_field TEXT, p_seconds INTEGER DEFAULT 0)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.guest_ai_days (day, ok, failed, seconds, save_clicks)
  SELECT (now() AT TIME ZONE 'utc')::date,
    (p_field = 'ok')::int, (p_field = 'failed')::int,
    CASE WHEN p_field IN ('ok', 'failed') THEN GREATEST(0, LEAST(3600, COALESCE(p_seconds, 0))) ELSE 0 END,
    (p_field = 'save_click')::int
  WHERE p_field IN ('ok', 'failed', 'save_click')
  ON CONFLICT (day) DO UPDATE SET
    ok = guest_ai_days.ok + EXCLUDED.ok,
    failed = guest_ai_days.failed + EXCLUDED.failed,
    seconds = guest_ai_days.seconds + EXCLUDED.seconds,
    save_clicks = guest_ai_days.save_clicks + EXCLUDED.save_clicks;
$$;

REVOKE ALL ON FUNCTION public.bump_guest_ai_day(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bump_guest_ai_day(TEXT, INTEGER) TO service_role;

-- The new step. The list here and in user_steps.sql must stay the same.
ALTER TABLE public.user_steps DROP CONSTRAINT IF EXISTS user_steps_step_check;
ALTER TABLE public.user_steps ADD CONSTRAINT user_steps_step_check
  CHECK (step IN ('open', 'ai_message', 'upload', 'test_fill', 'publish', 'results_view', 'export', 'guest_keep'));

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

-- { today, since, outcome_since,
--   days: [{ day, visitors, tries, ok, failed, seconds, save_clicks }] (newest
--     first, last 30 days with anything),
--   totals: { d1, d7, d30, all: { visitors, tries, ok, failed, seconds, save_clicks } },
--   kept: { d7, d30, all } }
-- outcome_since = the first day ok / failed / save_clicks were counted; before
-- it they are simply 0.
CREATE OR REPLACE FUNCTION public.get_guest_ai_stats()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  today DATE := (now() AT TIME ZONE 'utc')::date;
  result JSONB;
BEGIN
  IF NOT COALESCE(public.is_platform_admin(), FALSE) THEN
    RAISE EXCEPTION 'platform admins only' USING ERRCODE = '42501';
  END IF;

  WITH live AS (
    SELECT day, COUNT(*)::int AS visitors, SUM(tries)::int AS tries
    FROM public.guest_ai_trials GROUP BY day
  ),
  per_day AS (
    SELECT COALESCE(l.day, d.day) AS day,
      COALESCE(l.visitors, d.visitors, 0) AS visitors,
      COALESCE(l.tries, d.tries, 0) AS tries,
      COALESCE(d.ok, 0) AS ok, COALESCE(d.failed, 0) AS failed,
      COALESCE(d.seconds, 0) AS seconds, COALESCE(d.save_clicks, 0) AS save_clicks
    FROM live l FULL JOIN public.guest_ai_days d ON d.day = l.day
  ),
  kept AS (
    SELECT first_at FROM public.user_steps s
    WHERE s.step = 'guest_keep'
      AND NOT EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = s.user_id)
  ),
  spans(name, days_back) AS (VALUES ('d1', 1), ('d7', 7), ('d30', 30), ('all', 100000))
  SELECT jsonb_build_object(
    'today', to_char(today, 'YYYY-MM-DD'),
    'since', (SELECT to_char(MIN(day), 'YYYY-MM-DD') FROM per_day WHERE tries > 0),
    'outcome_since', (SELECT to_char(MIN(day), 'YYYY-MM-DD') FROM per_day WHERE ok + failed + save_clicks > 0),
    'days', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'day', to_char(day, 'YYYY-MM-DD'), 'visitors', visitors, 'tries', tries,
        'ok', ok, 'failed', failed, 'seconds', seconds, 'save_clicks', save_clicks) ORDER BY day DESC), '[]'::jsonb)
      FROM per_day WHERE day > today - 30
    ),
    'totals', (
      SELECT jsonb_object_agg(s.name, (
        SELECT jsonb_build_object(
          'visitors', COALESCE(SUM(visitors), 0), 'tries', COALESCE(SUM(tries), 0),
          'ok', COALESCE(SUM(ok), 0), 'failed', COALESCE(SUM(failed), 0),
          'seconds', COALESCE(SUM(seconds), 0), 'save_clicks', COALESCE(SUM(save_clicks), 0))
        FROM per_day WHERE day > today - s.days_back
      )) FROM spans s
    ),
    'kept', jsonb_build_object(
      'd7', (SELECT COUNT(*) FROM kept WHERE (first_at AT TIME ZONE 'utc')::date > today - 7),
      'd30', (SELECT COUNT(*) FROM kept WHERE (first_at AT TIME ZONE 'utc')::date > today - 30),
      'all', (SELECT COUNT(*) FROM kept)
    )
  ) INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_guest_ai_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_guest_ai_stats() TO authenticated;

NOTIFY pgrst, 'reload schema';
