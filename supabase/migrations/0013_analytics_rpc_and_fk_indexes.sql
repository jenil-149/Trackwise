-- Phase 2 Batch A: optimize rpc_get_analytics and add missing FK covering indexes.
-- 1) Replace the daily_series Cartesian join (O(S * E) per day + COUNT(DISTINCT)) and repeated
--    submissions scalar subqueries with single-pass CTEs + GROUP BY / UNION ALL (O(S + E)).
--    Preserves exact JSON response contract, SECURITY INVOKER, search_path='', auth.uid() guard,
--    RLS enforcement, timezone fallback, and function grants.
-- 2) Add covering indexes for the 3 unindexed foreign keys flagged by Supabase performance advisor.
--    Forward-only and idempotent. Does not drop or modify any existing indexes or tables.

CREATE OR REPLACE FUNCTION public.rpc_get_analytics(
    p_window_days integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_tz TEXT := 'UTC';
    v_days INTEGER := LEAST(GREATEST(COALESCE(p_window_days, 30), 7), 365);
    v_since TIMESTAMPTZ := pg_catalog.now() - pg_catalog.make_interval(days => v_days);
    v_problem_counts jsonb;
    v_concept_counts jsonb;
    v_mistake_counts jsonb;
    v_solve_breakdown jsonb;
    v_rec_outcomes jsonb;
    v_daily_series jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(NULLIF(p.timezone, ''), 'UTC')
    INTO v_tz
    FROM public.profiles p
    WHERE p.user_id = v_uid;

    BEGIN
        PERFORM pg_catalog.timezone(COALESCE(v_tz, 'UTC'), pg_catalog.now());
    EXCEPTION WHEN OTHERS THEN
        v_tz := 'UTC';
    END;

    SELECT pg_catalog.jsonb_build_object(
        'New', COUNT(*) FILTER (WHERE ups.status = 'New'),
        'Attempted', COUNT(*) FILTER (WHERE ups.status = 'Attempted'),
        'Solved', COUNT(*) FILTER (WHERE ups.status = 'Solved'),
        'Mastered', COUNT(*) FILTER (WHERE ups.status = 'Mastered')
    )
    INTO v_problem_counts
    FROM public.user_problem_status ups
    WHERE ups.user_id = v_uid;

    SELECT pg_catalog.jsonb_build_object(
        'insufficient_evidence', COUNT(*) FILTER (WHERE COALESCE(cm.mastery_state, 'insufficient_evidence') = 'insufficient_evidence'),
        'weak', COUNT(*) FILTER (WHERE cm.mastery_state = 'weak'),
        'developing', COUNT(*) FILTER (WHERE cm.mastery_state = 'developing'),
        'proficient', COUNT(*) FILTER (WHERE cm.mastery_state = 'proficient'),
        'strong', COUNT(*) FILTER (WHERE cm.mastery_state = 'strong')
    )
    INTO v_concept_counts
    FROM public.concepts c
    LEFT JOIN public.concept_mastery cm
      ON cm.concept_id = c.id
     AND cm.user_id = v_uid;

    SELECT pg_catalog.jsonb_build_object(
        'observing', COUNT(*) FILTER (WHERE dm.status = 'observing'),
        'open', COUNT(*) FILTER (WHERE dm.status = 'open'),
        'improving', COUNT(*) FILTER (WHERE dm.status = 'improving'),
        'resolved', COUNT(*) FILTER (WHERE dm.status = 'resolved'),
        'reopened', COUNT(*) FILTER (WHERE dm.status = 'reopened')
    )
    INTO v_mistake_counts
    FROM public.detected_mistakes dm
    WHERE dm.user_id = v_uid;

    SELECT pg_catalog.jsonb_build_object(
        'completed', COUNT(*) FILTER (WHERE ro.outcome_status = 'completed'),
        'skipped', COUNT(*) FILTER (WHERE ro.outcome_status = 'skipped'),
        'deferred', COUNT(*) FILTER (WHERE ro.outcome_status = 'deferred')
    )
    INTO v_rec_outcomes
    FROM public.recommendation_outcomes ro
    WHERE ro.user_id = v_uid
      AND ro.recorded_at >= v_since;

    -- Single scan of windowed submissions & practice_events for both breakdown and daily series.
    WITH windowed_submissions AS (
        SELECT
            s.id,
            s.outcome,
            (s.submitted_at AT TIME ZONE v_tz)::date AS day_bucket
        FROM public.submissions s
        WHERE s.user_id = v_uid
          AND s.submitted_at >= v_since
    ),
    windowed_events AS (
        SELECT
            pe.id,
            pe.independence_status,
            pe.hints_used_count,
            pe.editorial_viewed,
            pe.solution_viewed,
            pe.external_help_used,
            (pe.created_at AT TIME ZONE v_tz)::date AS day_bucket
        FROM public.practice_events pe
        WHERE pe.user_id = v_uid
          AND pe.created_at >= v_since
    ),
    reflected_subs AS (
        SELECT DISTINCT pe2.submission_id
        FROM public.practice_events pe2
        WHERE pe2.user_id = v_uid
          AND pe2.submission_id IS NOT NULL
    ),
    sub_totals AS (
        SELECT
            COUNT(*) AS total_submissions,
            COUNT(*) FILTER (WHERE ws.outcome = 'Accepted') AS accepted_submissions,
            COUNT(*) FILTER (
                WHERE ws.outcome = 'Accepted'
                  AND rs.submission_id IS NULL
            ) AS unreflected_accepted_submissions
        FROM windowed_submissions ws
        LEFT JOIN reflected_subs rs
          ON rs.submission_id = ws.id
    ),
    event_totals AS (
        SELECT
            COUNT(*) FILTER (
                WHERE we.independence_status = 'independent'
                  AND we.hints_used_count = 0
                  AND NOT we.editorial_viewed
                  AND NOT we.solution_viewed
                  AND NOT we.external_help_used
            ) AS independent_reflections,
            COUNT(*) FILTER (
                WHERE we.independence_status <> 'independent'
                   OR we.hints_used_count > 0
                   OR we.editorial_viewed
                   OR we.solution_viewed
                   OR we.external_help_used
            ) AS assisted_reflections
        FROM windowed_events we
    ),
    daily_combined AS (
        SELECT
            day_bucket,
            SUM(sub_cnt)::bigint AS sub_total,
            SUM(acc_cnt)::bigint AS acc_total,
            SUM(ref_cnt)::bigint AS ref_total
        FROM (
            SELECT
                ws.day_bucket,
                COUNT(*) AS sub_cnt,
                COUNT(*) FILTER (WHERE ws.outcome = 'Accepted') AS acc_cnt,
                0::bigint AS ref_cnt
            FROM windowed_submissions ws
            GROUP BY ws.day_bucket
            UNION ALL
            SELECT
                we.day_bucket,
                0::bigint AS sub_cnt,
                0::bigint AS acc_cnt,
                COUNT(*) AS ref_cnt
            FROM windowed_events we
            GROUP BY we.day_bucket
        ) per_source
        GROUP BY day_bucket
    )
    SELECT
        pg_catalog.jsonb_build_object(
            'independent_reflections', et.independent_reflections,
            'assisted_reflections', et.assisted_reflections,
            'total_submissions', st.total_submissions,
            'accepted_submissions', st.accepted_submissions,
            'unreflected_accepted_submissions', st.unreflected_accepted_submissions
        ),
        COALESCE(
            (
                SELECT pg_catalog.jsonb_agg(
                    pg_catalog.jsonb_build_object(
                        'date', dc.day_bucket::text,
                        'submissions', dc.sub_total,
                        'accepted', dc.acc_total,
                        'reflections', dc.ref_total
                    )
                    ORDER BY dc.day_bucket ASC
                )
                FROM daily_combined dc
            ),
            '[]'::jsonb
        )
    INTO v_solve_breakdown, v_daily_series
    FROM sub_totals st
    CROSS JOIN event_totals et;

    RETURN pg_catalog.jsonb_build_object(
        'window_days', v_days,
        'timezone', v_tz,
        'problem_status_counts', v_problem_counts,
        'concept_mastery_counts', v_concept_counts,
        'mistake_lifecycle_counts', v_mistake_counts,
        'solve_independence_breakdown', v_solve_breakdown,
        'recommendation_outcomes', v_rec_outcomes,
        'daily_series', v_daily_series
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_get_analytics(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_get_analytics(integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.rpc_get_analytics(integer) TO authenticated;

-- Covering indexes for foreign keys flagged by Supabase performance advisor (0001_unindexed_foreign_keys).
CREATE INDEX IF NOT EXISTS idx_llm_feedback_analysis_user_sha
    ON public.llm_feedback (analysis_id, user_id, code_sha256);

CREATE INDEX IF NOT EXISTS idx_readiness_assessments_problem_id
    ON public.readiness_assessments (problem_id)
    WHERE problem_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_readiness_assessments_submission_id
    ON public.readiness_assessments (submission_id)
    WHERE submission_id IS NOT NULL;
