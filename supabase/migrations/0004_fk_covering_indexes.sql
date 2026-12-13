-- Add single-column covering indexes for foreign keys referencing public.problems(id).

CREATE INDEX IF NOT EXISTS practice_events_problem_id_idx
    ON public.practice_events(problem_id);

CREATE INDEX IF NOT EXISTS submissions_problem_id_idx
    ON public.submissions(problem_id);
