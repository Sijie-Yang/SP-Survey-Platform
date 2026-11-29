-- 平台管理 → 项目概览 and 模板管理: small list rows instead of whole rows.
-- Run once in the Supabase SQL editor; safe to run again.
--
-- The overview used to read every column of every project in one request
-- (both survey configs, the SP-Scheme page HTML, media lists, metadata).
-- With ~500 projects that request hit the database time limit (57014
-- "canceling statement due to statement timeout") and the page showed
-- "0 projects". This function returns only what the table shows: names, dates,
-- the image count, the question names and types (for the duplicate-ID check),
-- and a few facts about the uploaded page (for the SP-Scheme column).
-- Opening a project still reads its full row.
--
-- Without this file the overview still loads, just without image counts and
-- the SP-Scheme column.

-- Named elements of an element list, depth first, nested panels included:
-- [{name, type}, ...] (the same walk as src/lib/questionNames.js).
CREATE OR REPLACE FUNCTION public.admin_overview_elements(p_elements JSONB)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_out JSONB := '[]'::JSONB;
  v_el  JSONB;
BEGIN
  IF jsonb_typeof(p_elements) IS DISTINCT FROM 'array' THEN
    RETURN v_out;
  END IF;
  FOR v_el IN SELECT value FROM jsonb_array_elements(p_elements) LOOP
    CONTINUE WHEN jsonb_typeof(v_el) IS DISTINCT FROM 'object';
    IF COALESCE(v_el->>'name', '') <> '' THEN
      v_out := v_out || jsonb_build_array(jsonb_build_object('name', v_el->>'name', 'type', v_el->>'type'));
    END IF;
    v_out := v_out
      || public.admin_overview_elements(v_el->'elements')
      || public.admin_overview_elements(v_el->'templateElements');
  END LOOP;
  RETURN v_out;
END;
$$;

-- Named elements of every page of a survey config.
CREATE OR REPLACE FUNCTION public.admin_overview_questions(p_config JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT jsonb_agg(q ORDER BY pg.ord, qs.ord)
       FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(p_config->'pages') = 'array' THEN p_config->'pages' ELSE '[]'::JSONB END
            ) WITH ORDINALITY AS pg(page, ord)
       CROSS JOIN LATERAL jsonb_array_elements(public.admin_overview_elements(pg.page->'elements'))
            WITH ORDINALITY AS qs(q, ord)),
    '[]'::JSONB);
$$;

-- What the SP-Scheme column needs from one config, without the page HTML:
-- whether it has a page, convertedFrom, a fingerprint of page + linked
-- folders + allowed hosts (to tell "draft differs from published"), and
-- whether it holds an SP-Scheme question package.
CREATE OR REPLACE FUNCTION public.admin_overview_site(p_config JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'hasHtml', COALESCE(p_config->'spSite'->>'html', '') <> '',
    'convertedFrom', p_config->'spSite'->'convertedFrom',
    'fingerprint', md5(
      COALESCE(p_config->'spSite'->>'html', '') || '|'
      || COALESCE((p_config->'spSite'->'mediaFolders')::TEXT, '[]') || '|'
      || COALESCE((p_config->'spSite'->'allowedHosts')::TEXT, '[]')),
    'hasPackage', COALESCE(p_config->'spScheme', 'null'::JSONB) NOT IN ('null'::JSONB, 'false'::JSONB)
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_project_overview()
RETURNS SETOF JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT COALESCE(public.is_platform_admin(), FALSE) THEN
    RAISE EXCEPTION 'platform admins only' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT jsonb_build_object(
    'id', p.id,
    'user_id', p.user_id,
    'name', p.name,
    'description', p.description,
    'template_id', p.template_id,
    'created_at', p.created_at,
    'updated_at', p.updated_at,
    'draft_updated_at', p.draft_updated_at,
    'release_managed', p.release_managed,
    'published_version', p.published_version,
    'published_at', p.published_at,
    'copied_from', p.metadata->'copiedFrom',
    'image_count', CASE WHEN jsonb_typeof(p.preloaded_images) = 'array'
                        THEN jsonb_array_length(p.preloaded_images) ELSE 0 END,
    -- The config the admin edits (draft, else the saved config).
    'questions', public.admin_overview_questions(COALESCE(p.survey_config_draft, p.survey_config)),
    'site', public.admin_overview_site(COALESCE(p.survey_config_draft, p.survey_config)),
    -- What participants get when the project is release-managed.
    'published_questions', CASE WHEN p.release_managed AND p.survey_config_published IS NOT NULL
                                THEN public.admin_overview_questions(p.survey_config_published) END,
    'published_site', CASE WHEN p.release_managed AND p.survey_config_published IS NOT NULL
                           THEN public.admin_overview_site(p.survey_config_published) END
  )
  FROM public.projects p
  ORDER BY p.updated_at DESC NULLS LAST;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_project_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_project_overview() TO authenticated;

-- 平台管理 → 模板管理: the number of library images of every template.
-- The template list reads its other columns directly (without survey_config
-- and preloaded_images, which were ~20 MB for ~400 templates); only this
-- count needs the database.
CREATE OR REPLACE FUNCTION public.admin_template_image_counts()
RETURNS TABLE (id TEXT, image_count INTEGER)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT COALESCE(public.is_platform_admin(), FALSE) THEN
    RAISE EXCEPTION 'platform admins only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT t.id::TEXT,
         CASE WHEN jsonb_typeof(t.preloaded_images) = 'array'
              THEN jsonb_array_length(t.preloaded_images) ELSE 0 END
  FROM public.templates t;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_template_image_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_template_image_counts() TO authenticated;
