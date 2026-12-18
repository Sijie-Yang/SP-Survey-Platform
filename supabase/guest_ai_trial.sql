-- Homepage "try without an account": how many first versions the built-in AI
-- wrote today for visitors who are not signed in.
--
-- One row per day and visitor. The visitor is a hash of their IP address and
-- the day (made by the Worker), never the address itself, and it changes every
-- day. Only the Worker (service role) reads or writes it.
--
-- claim_guest_ai(ip_hash, per_visitor, per_day) counts one try and says whether
-- it is allowed, in one step, so two tries at the same moment cannot both pass
-- the last free place.
--
-- Run once in the Supabase SQL editor. Safe to run again.

CREATE TABLE IF NOT EXISTS public.guest_ai_trials (
  day        DATE NOT NULL,
  ip_hash    TEXT NOT NULL,
  tries      INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (day, ip_hash)
);

ALTER TABLE public.guest_ai_trials ENABLE ROW LEVEL SECURITY;
-- No policies: browsers cannot read or write it.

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
  -- Rows older than a week are not needed: keep only the day's totals
  -- (guest_ai_days, made by guest_ai_stats.sql; skipped until that is run).
  IF to_regclass('public.guest_ai_days') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.guest_ai_days (day, visitors, tries)
      SELECT day, COUNT(*), SUM(tries) FROM public.guest_ai_trials WHERE day < $1 - 7 GROUP BY day
      ON CONFLICT (day) DO UPDATE SET visitors = EXCLUDED.visitors, tries = EXCLUDED.tries' USING today;
  END IF;
  DELETE FROM public.guest_ai_trials WHERE day < today - 7;
  RETURN json_build_object('allowed', true, 'used', mine + 1);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_guest_ai(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_guest_ai(TEXT, INTEGER, INTEGER) TO service_role;
REVOKE ALL ON public.guest_ai_trials FROM anon, authenticated;
GRANT ALL ON public.guest_ai_trials TO service_role;

NOTIFY pgrst, 'reload schema';
