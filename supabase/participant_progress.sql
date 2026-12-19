-- Participant progress, records and shared cells (for AI-written pages that run over
-- several steps or visits: a field task, a diary, a booking).
-- Run once in the Supabase SQL editor; safe to run again.
--
-- What it adds
--   participant_progress  the participant's draft (answers + what the page keeps in its own
--                         storage), saved while they work. They can continue on another phone
--                         with their own link, and the researcher sees who is still in progress.
--   participant_records   rows that only grow: what the page adds (a GPS point, a log line),
--                         files the participant saved, and every earlier value of an answer
--                         ("_history"), so a corrected mistake never deletes the first answer.
--   shared_cells          one table per study that every participant's page can read: a cell
--                         holds at most `capacity` people, decided here in the database (two
--                         people pressing at the same moment cannot both get the last place).
--
-- Every participant call carries a secret token that only their browser (and their continue
-- link) knows. The first call binds the token to the participant; later calls must match it.
-- Researchers (owner and collaborators) can read everything of their own studies and can free
-- a shared cell. Deleting a study deletes all of it.
--
-- 在 Supabase SQL 编辑器中执行一次即可，可重复执行。
-- 中途进度、只追加的记录（含每次改答案前的旧值）、参与者之间共享的格子（一格限几人由数据库保证）。

-- ── Tables ───────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.participant_progress (
  project_id     TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  participant_id TEXT NOT NULL,
  token_hash     TEXT NOT NULL,
  draft          JSONB,
  survey_json    JSONB,
  is_test        BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at   TIMESTAMPTZ,
  PRIMARY KEY (project_id, participant_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS participant_progress_token
  ON public.participant_progress (project_id, token_hash);

CREATE TABLE IF NOT EXISTS public.participant_records (
  id             BIGSERIAL PRIMARY KEY,
  project_id     TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  participant_id TEXT NOT NULL,
  list           TEXT NOT NULL,
  item           JSONB,
  recorded_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS participant_records_lookup
  ON public.participant_records (project_id, participant_id, list, id);

CREATE TABLE IF NOT EXISTS public.shared_cells (
  project_id     TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  tbl            TEXT NOT NULL,
  cell           TEXT NOT NULL,
  participant_id TEXT NOT NULL,
  note           JSONB,
  claimed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, tbl, cell, participant_id)
);
CREATE INDEX IF NOT EXISTS shared_cells_holder
  ON public.shared_cells (project_id, tbl, participant_id);

ALTER TABLE public.participant_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participant_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_cells ENABLE ROW LEVEL SECURITY;

-- ── Researcher access (participants only go through the functions below) ────

CREATE OR REPLACE FUNCTION public.can_read_study(p_project_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member BOOLEAN := false;
BEGIN
  IF auth.uid() IS NULL OR p_project_id IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.projects WHERE id = p_project_id AND user_id = auth.uid()) THEN RETURN true; END IF;
  IF to_regprocedure('public.is_project_collaborator(text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.is_project_collaborator($1)' INTO v_member USING p_project_id;
  END IF;
  RETURN COALESCE(v_member, false);
END;
$$;
REVOKE ALL ON FUNCTION public.can_read_study(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_read_study(TEXT) TO authenticated;

DROP POLICY IF EXISTS "participant_progress_researcher_select" ON public.participant_progress;
CREATE POLICY "participant_progress_researcher_select" ON public.participant_progress
  FOR SELECT TO authenticated USING (public.can_read_study(project_id));
DROP POLICY IF EXISTS "participant_progress_researcher_delete" ON public.participant_progress;
CREATE POLICY "participant_progress_researcher_delete" ON public.participant_progress
  FOR DELETE TO authenticated USING (public.can_read_study(project_id));

DROP POLICY IF EXISTS "participant_records_researcher_select" ON public.participant_records;
CREATE POLICY "participant_records_researcher_select" ON public.participant_records
  FOR SELECT TO authenticated USING (public.can_read_study(project_id));
DROP POLICY IF EXISTS "participant_records_researcher_delete" ON public.participant_records;
CREATE POLICY "participant_records_researcher_delete" ON public.participant_records
  FOR DELETE TO authenticated USING (public.can_read_study(project_id));

DROP POLICY IF EXISTS "shared_cells_researcher_select" ON public.shared_cells;
CREATE POLICY "shared_cells_researcher_select" ON public.shared_cells
  FOR SELECT TO authenticated USING (public.can_read_study(project_id));
DROP POLICY IF EXISTS "shared_cells_researcher_delete" ON public.shared_cells;
CREATE POLICY "shared_cells_researcher_delete" ON public.shared_cells
  FOR DELETE TO authenticated USING (public.can_read_study(project_id));

-- ── Participant identity ─────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.participant_token_hash(p_token TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$ SELECT encode(sha256(convert_to(COALESCE(p_token, ''), 'UTF8')), 'hex') $$;

-- True when the token belongs to this participant. A participant seen for the first time
-- gets the token bound to them here.
CREATE OR REPLACE FUNCTION public.participant_token_ok(p_project_id TEXT, p_participant_id TEXT, p_token TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hash TEXT;
BEGIN
  IF p_project_id IS NULL OR length(p_project_id) > 256
    OR p_participant_id IS NULL OR length(p_participant_id) = 0 OR length(p_participant_id) > 200
    OR p_token IS NULL OR length(p_token) < 20 OR length(p_token) > 200 THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_project_id) THEN RETURN false; END IF;
  INSERT INTO public.participant_progress (project_id, participant_id, token_hash)
  VALUES (p_project_id, p_participant_id, public.participant_token_hash(p_token))
  ON CONFLICT DO NOTHING;
  SELECT token_hash INTO v_hash FROM public.participant_progress
  WHERE project_id = p_project_id AND participant_id = p_participant_id;
  RETURN v_hash IS NOT NULL AND v_hash = public.participant_token_hash(p_token);
END;
$$;
REVOKE ALL ON FUNCTION public.participant_token_ok(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.participant_token_ok(TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

-- A value kept in the history as it was, or (when large) only how large it was.
CREATE OR REPLACE FUNCTION public.participant_history_value(p_value JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN p_value IS NULL THEN NULL
              WHEN length(p_value::TEXT) > 20000 THEN jsonb_build_object('_large', true, 'chars', length(p_value::TEXT))
              ELSE p_value END
$$;

-- ── Progress ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.save_participant_progress(
  p_project_id TEXT, p_participant_id TEXT, p_token TEXT,
  p_draft JSONB, p_survey_json JSONB DEFAULT NULL, p_is_test BOOLEAN DEFAULT false)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.participant_progress%ROWTYPE;
  v_old JSONB;
  v_new JSONB;
  v_key TEXT;
  v_sub TEXT;
  v_count INTEGER := 0;
BEGIN
  IF p_draft IS NULL OR jsonb_typeof(p_draft) <> 'object' OR length(p_draft::TEXT) > 2000000
    OR (p_survey_json IS NOT NULL AND length(p_survey_json::TEXT) > 3000000) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_large');
  END IF;
  IF NOT public.participant_token_ok(p_project_id, p_participant_id, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_allowed');
  END IF;
  SELECT * INTO v_row FROM public.participant_progress
  WHERE project_id = p_project_id AND participant_id = p_participant_id
  FOR UPDATE;
  IF v_row.completed_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'completed');
  END IF;

  -- Every answer (and every value the page keeps in its storage) that changed: its new value
  -- goes into the history, so earlier values are never lost.
  v_old := COALESCE(v_row.draft->'surveyData', '{}'::JSONB);
  v_new := COALESCE(p_draft->'surveyData', '{}'::JSONB);
  FOR v_key IN SELECT k FROM (SELECT jsonb_object_keys(v_new) AS k UNION SELECT jsonb_object_keys(v_old)) keys LOOP
    EXIT WHEN v_count >= 200;
    CONTINUE WHEN v_key IN ('__sp_page_text', '__sp_requests');
    IF v_key = '__sp_page_state' THEN
      FOR v_sub IN SELECT k FROM (
        SELECT jsonb_object_keys(CASE WHEN jsonb_typeof(v_new->v_key) = 'object' THEN v_new->v_key ELSE '{}'::JSONB END) AS k
        UNION SELECT jsonb_object_keys(CASE WHEN jsonb_typeof(v_old->v_key) = 'object' THEN v_old->v_key ELSE '{}'::JSONB END)) keys LOOP
        EXIT WHEN v_count >= 200;
        IF (v_old->v_key->v_sub) IS DISTINCT FROM (v_new->v_key->v_sub) THEN
          INSERT INTO public.participant_records (project_id, participant_id, list, item)
          VALUES (p_project_id, p_participant_id, '_history',
            jsonb_build_object('storage', v_sub, 'value', public.participant_history_value(v_new->v_key->v_sub)));
          v_count := v_count + 1;
        END IF;
      END LOOP;
    ELSIF (v_old->v_key) IS DISTINCT FROM (v_new->v_key) THEN
      INSERT INTO public.participant_records (project_id, participant_id, list, item)
      VALUES (p_project_id, p_participant_id, '_history',
        jsonb_build_object('answer', v_key, 'value', public.participant_history_value(v_new->v_key)));
      v_count := v_count + 1;
    END IF;
  END LOOP;

  UPDATE public.participant_progress
  SET draft = p_draft,
      survey_json = COALESCE(p_survey_json, survey_json),
      is_test = is_test OR COALESCE(p_is_test, false),
      updated_at = now()
  WHERE project_id = p_project_id AND participant_id = p_participant_id;
  RETURN jsonb_build_object('ok', true, 'saved_at', now(), 'has_survey', (COALESCE(p_survey_json, v_row.survey_json) IS NOT NULL));
END;
$$;
REVOKE ALL ON FUNCTION public.save_participant_progress(TEXT, TEXT, TEXT, JSONB, JSONB, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_participant_progress(TEXT, TEXT, TEXT, JSONB, JSONB, BOOLEAN) TO anon, authenticated;

-- The continue link: the token alone finds the participant's saved draft.
CREATE OR REPLACE FUNCTION public.load_participant_progress(p_project_id TEXT, p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.participant_progress%ROWTYPE;
BEGIN
  IF p_token IS NULL OR length(p_token) < 20 OR length(p_token) > 200 THEN RETURN NULL; END IF;
  SELECT * INTO v_row FROM public.participant_progress
  WHERE project_id = p_project_id AND token_hash = public.participant_token_hash(p_token);
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'participant_id', v_row.participant_id,
    'draft', v_row.draft,
    'survey_json', v_row.survey_json,
    'completed', v_row.completed_at IS NOT NULL,
    'updated_at', v_row.updated_at);
END;
$$;
REVOKE ALL ON FUNCTION public.load_participant_progress(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.load_participant_progress(TEXT, TEXT) TO anon, authenticated;

-- When the response is stored, the progress row says so (here in the database, so it does
-- not depend on the browser). Never stops a response from being saved.
CREATE OR REPLACE FUNCTION public.participant_progress_on_response()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  BEGIN
    UPDATE public.participant_progress
    SET completed_at = COALESCE(completed_at, now())
    WHERE project_id = NEW.project_id::TEXT AND participant_id = NEW.participant_id::TEXT;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS participant_progress_on_response ON public.survey_responses;
CREATE TRIGGER participant_progress_on_response
  AFTER INSERT ON public.survey_responses
  FOR EACH ROW
  WHEN (NEW.participant_id IS NOT NULL)
  EXECUTE FUNCTION public.participant_progress_on_response();

-- The browser says so too (a response saved to the researcher's own database never reaches
-- the trigger above).
CREATE OR REPLACE FUNCTION public.finish_participant_progress(p_project_id TEXT, p_participant_id TEXT, p_token TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.participant_token_ok(p_project_id, p_participant_id, p_token) THEN RETURN false; END IF;
  UPDATE public.participant_progress SET completed_at = COALESCE(completed_at, now())
  WHERE project_id = p_project_id AND participant_id = p_participant_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_participant_progress(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finish_participant_progress(TEXT, TEXT, TEXT) TO anon, authenticated;

-- ── Records (lists that only grow) ───────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.add_participant_records(
  p_project_id TEXT, p_participant_id TEXT, p_token TEXT, p_items JSONB)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_list TEXT;
  v_at TIMESTAMPTZ;
  v_added INTEGER := 0;
  v_have INTEGER;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 500 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_items');
  END IF;
  IF NOT public.participant_token_ok(p_project_id, p_participant_id, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_allowed');
  END IF;
  SELECT COUNT(*) INTO v_have FROM public.participant_records
  WHERE project_id = p_project_id AND participant_id = p_participant_id AND list NOT LIKE '\_%';
  IF v_have + jsonb_array_length(p_items) > 100000 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_many');
  END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_list := v_item->>'list';
    -- Names starting with "_" belong to the platform (history, files, shared cells).
    IF v_list IS NULL OR v_list !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$' OR length((v_item->'item')::TEXT) > 20000 THEN
      CONTINUE;
    END IF;
    BEGIN
      v_at := (v_item->>'at')::TIMESTAMPTZ;
    EXCEPTION WHEN OTHERS THEN
      v_at := NULL;
    END;
    INSERT INTO public.participant_records (project_id, participant_id, list, item, recorded_at)
    VALUES (p_project_id, p_participant_id, v_list, v_item->'item', v_at);
    v_added := v_added + 1;
  END LOOP;
  UPDATE public.participant_progress SET updated_at = now()
  WHERE project_id = p_project_id AND participant_id = p_participant_id;
  RETURN jsonb_build_object('ok', true, 'added', v_added);
END;
$$;
REVOKE ALL ON FUNCTION public.add_participant_records(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_participant_records(TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;

-- The participant's own rows of one list (their page reads them back after a break).
CREATE OR REPLACE FUNCTION public.get_participant_records(
  p_project_id TEXT, p_participant_id TEXT, p_token TEXT, p_list TEXT)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.participant_token_ok(p_project_id, p_participant_id, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_allowed');
  END IF;
  RETURN jsonb_build_object('ok', true, 'items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('item', r.item, 'at', COALESCE(r.recorded_at, r.created_at)) ORDER BY r.id)
    FROM (SELECT * FROM public.participant_records
          WHERE project_id = p_project_id AND participant_id = p_participant_id AND list = p_list
          ORDER BY id LIMIT 20000) r), '[]'::JSONB));
END;
$$;
REVOKE ALL ON FUNCTION public.get_participant_records(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_participant_records(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- ── Shared cells ─────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.shared_cells_state(p_project_id TEXT, p_tbl TEXT, p_participant_id TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'ok', true,
    'cells', COALESCE((SELECT jsonb_object_agg(cell, n) FROM (
      SELECT cell, COUNT(*) AS n FROM public.shared_cells
      WHERE project_id = p_project_id AND tbl = p_tbl GROUP BY cell) c), '{}'::JSONB),
    'mine', COALESCE((SELECT jsonb_agg(cell ORDER BY claimed_at) FROM public.shared_cells
      WHERE project_id = p_project_id AND tbl = p_tbl AND participant_id = p_participant_id), '[]'::JSONB))
$$;
REVOKE ALL ON FUNCTION public.shared_cells_state(TEXT, TEXT, TEXT) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.shared_cells_valid(p_tbl TEXT, p_cell TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$ SELECT p_tbl ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$' AND (p_cell IS NULL OR (length(p_cell) BETWEEN 1 AND 200)) $$;

CREATE OR REPLACE FUNCTION public.shared_list(p_project_id TEXT, p_tbl TEXT, p_participant_id TEXT, p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.shared_cells_valid(p_tbl, NULL) THEN RETURN jsonb_build_object('ok', false, 'reason', 'bad_name'); END IF;
  IF NOT public.participant_token_ok(p_project_id, p_participant_id, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_allowed');
  END IF;
  RETURN public.shared_cells_state(p_project_id, p_tbl, p_participant_id);
END;
$$;
REVOKE ALL ON FUNCTION public.shared_list(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.shared_list(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- Take a place in a cell. p_from: a cell of the same participant to give up in the same step
-- (a change of booking): either both happen or neither does.
CREATE OR REPLACE FUNCTION public.shared_claim(
  p_project_id TEXT, p_tbl TEXT, p_cell TEXT, p_participant_id TEXT, p_token TEXT,
  p_capacity INTEGER DEFAULT 1, p_max_per_person INTEGER DEFAULT 0, p_note JSONB DEFAULT NULL,
  p_from TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_taken INTEGER;
  v_mine INTEGER;
  v_capacity INTEGER := GREATEST(1, LEAST(COALESCE(p_capacity, 1), 100000));
BEGIN
  IF NOT public.shared_cells_valid(p_tbl, p_cell) OR p_cell IS NULL
    OR (p_note IS NOT NULL AND length(p_note::TEXT) > 2000) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_name');
  END IF;
  IF NOT public.participant_token_ok(p_project_id, p_participant_id, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_allowed');
  END IF;
  -- One change at a time per shared table, so two people cannot take the last place together.
  PERFORM pg_advisory_xact_lock(hashtextextended('shared/' || p_project_id || '/' || p_tbl, 0));

  IF EXISTS (SELECT 1 FROM public.shared_cells WHERE project_id = p_project_id AND tbl = p_tbl
             AND cell = p_cell AND participant_id = p_participant_id) THEN
    UPDATE public.shared_cells SET note = COALESCE(p_note, note)
    WHERE project_id = p_project_id AND tbl = p_tbl AND cell = p_cell AND participant_id = p_participant_id;
    RETURN public.shared_cells_state(p_project_id, p_tbl, p_participant_id) || jsonb_build_object('already', true);
  END IF;
  IF p_from IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.shared_cells WHERE project_id = p_project_id
             AND tbl = p_tbl AND cell = p_from AND participant_id = p_participant_id) THEN
    RETURN public.shared_cells_state(p_project_id, p_tbl, p_participant_id) || jsonb_build_object('ok', false, 'reason', 'not_held');
  END IF;

  SELECT COUNT(*) INTO v_taken FROM public.shared_cells
  WHERE project_id = p_project_id AND tbl = p_tbl AND cell = p_cell;
  IF v_taken >= v_capacity THEN
    RETURN public.shared_cells_state(p_project_id, p_tbl, p_participant_id) || jsonb_build_object('ok', false, 'reason', 'full');
  END IF;
  SELECT COUNT(*) INTO v_mine FROM public.shared_cells
  WHERE project_id = p_project_id AND tbl = p_tbl AND participant_id = p_participant_id
    AND (p_from IS NULL OR cell <> p_from);
  IF COALESCE(p_max_per_person, 0) > 0 AND v_mine >= p_max_per_person THEN
    RETURN public.shared_cells_state(p_project_id, p_tbl, p_participant_id) || jsonb_build_object('ok', false, 'reason', 'limit');
  END IF;

  IF p_from IS NOT NULL THEN
    DELETE FROM public.shared_cells
    WHERE project_id = p_project_id AND tbl = p_tbl AND cell = p_from AND participant_id = p_participant_id;
  END IF;
  INSERT INTO public.shared_cells (project_id, tbl, cell, participant_id, note)
  VALUES (p_project_id, p_tbl, p_cell, p_participant_id, p_note);
  INSERT INTO public.participant_records (project_id, participant_id, list, item)
  VALUES (p_project_id, p_participant_id, '_shared',
    jsonb_build_object('table', p_tbl, 'cell', p_cell, 'action', CASE WHEN p_from IS NULL THEN 'claim' ELSE 'move' END, 'from', p_from, 'note', p_note));
  RETURN public.shared_cells_state(p_project_id, p_tbl, p_participant_id);
END;
$$;
REVOKE ALL ON FUNCTION public.shared_claim(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.shared_claim(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, JSONB, TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.shared_release(
  p_project_id TEXT, p_tbl TEXT, p_cell TEXT, p_participant_id TEXT, p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.shared_cells_valid(p_tbl, p_cell) OR p_cell IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_name');
  END IF;
  IF NOT public.participant_token_ok(p_project_id, p_participant_id, p_token) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_allowed');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('shared/' || p_project_id || '/' || p_tbl, 0));
  DELETE FROM public.shared_cells
  WHERE project_id = p_project_id AND tbl = p_tbl AND cell = p_cell AND participant_id = p_participant_id;
  IF FOUND THEN
    INSERT INTO public.participant_records (project_id, participant_id, list, item)
    VALUES (p_project_id, p_participant_id, '_shared', jsonb_build_object('table', p_tbl, 'cell', p_cell, 'action', 'release'));
  END IF;
  RETURN public.shared_cells_state(p_project_id, p_tbl, p_participant_id);
END;
$$;
REVOKE ALL ON FUNCTION public.shared_release(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.shared_release(TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
