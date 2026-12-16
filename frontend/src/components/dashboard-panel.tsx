"use client";

import { Brain, Fire, WarningOctagon } from "@phosphor-icons/react";
import Link from "next/link";
import { ConceptMasteryBadge, MistakeStatusBadge, WorkoutActionBadge } from "@/components/status-badge";
import { EmptyState, MetricStrip } from "@/components/ui/primitives";
import type { LearnerProfileResponse, MasteryState, WorkoutResponse } from "@/types/api";

const ORDER: Record<MasteryState, number> = {
  weak: 0,
  developing: 1,
  insufficient_evidence: 2,
  proficient: 3,
  strong: 4,
};

export function DashboardPanel({
  profile,
  workout,
}: {
  profile: LearnerProfileResponse;
  workout?: WorkoutResponse | null;
}) {
  const sortedConcepts = [...profile.concepts].sort(
    (a, b) =>
      ORDER[a.mastery_state] - ORDER[b.mastery_state] ||
      a.concept_name.localeCompare(b.concept_name),
  );

  const nextTasks = workout?.due_today.slice(0, 3) ?? [];

  return (
    <div className="space-y-6">
      <MetricStrip
        items={[
          { label: "Solved", value: profile.solved_problem_count, tone: "accent" },
          { label: "Mastered", value: profile.mastered_problem_count, tone: "ok" },
          {
            label: "Proficient / Strong",
            value: `${profile.proficient_count + profile.strong_count} / ${profile.concepts.length}`,
            tone: "default",
          },
          {
            label: "Active mistakes",
            value: profile.active_mistake_patterns.length,
            tone: profile.active_mistake_patterns.length > 0 ? "danger" : "default",
          },
        ]}
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section aria-labelledby="concepts-list-heading" className="space-y-3 xl:col-span-8">
          <div className="flex items-center justify-between gap-2">
            <h2 id="concepts-list-heading" className="text-sm font-semibold text-[var(--text)]">
              Concept mastery
            </h2>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              Accepted alone stays Insufficient Evidence
            </span>
          </div>

          {sortedConcepts.length === 0 ? (
            <EmptyState
              icon={<Brain size={24} aria-hidden="true" />}
              title="No concept evidence yet"
              action={
                <Link
                  href="/problems"
                  className="inline-flex min-h-[var(--control-sm)] items-center rounded-[var(--radius-md)] bg-[var(--accent)] px-3.5 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                >
                  Open catalogue
                </Link>
              }
            />
          ) : (
            <div className="divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
              {sortedConcepts.map((c) => {
                const confPct =
                  c.confidence !== null && c.confidence !== undefined
                    ? `${Math.round(c.confidence * 100)}%`
                    : "—";
                return (
                  <div
                    key={c.concept_id}
                    className="flex flex-wrap items-center justify-between gap-[var(--space-3)] px-[var(--space-4)] py-[var(--space-3)] text-[length:var(--text-sm)] transition hover:bg-[var(--surface-muted)]"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-[var(--space-2)]">
                        <Link
                          href={`/dashboard/concepts/${c.concept_key}`}
                          className="font-medium text-[var(--text)] hover:text-[var(--accent)] hover:underline"
                        >
                          {c.concept_name}
                        </Link>
                        {c.unreflected_accepted_count > 0 &&
                        c.mastery_state === "insufficient_evidence" ? (
                          <span className="font-mono text-[length:var(--text-xs)] text-[var(--warn)]">
                            {c.unreflected_accepted_count} accepted attempt(s) awaiting reflection
                          </span>
                        ) : null}
                      </div>
                      <p className="font-mono text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
                        {c.verified_evidence_count} verified · {c.distinct_problem_count} problem(s) ·{" "}
                        conf {confPct}
                      </p>
                    </div>

                    <ConceptMasteryBadge state={c.mastery_state} />
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <div className="space-y-6 xl:col-span-4">
          <section aria-labelledby="next-practice-heading" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2
                id="next-practice-heading"
                className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text)]"
              >
                <Fire size={15} className="text-[var(--accent)]" aria-hidden="true" />
                <span>Next practice</span>
              </h2>
              <Link
                href="/workout"
                className="text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Full queue
              </Link>
            </div>

            {nextTasks.length === 0 ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-xs text-[var(--text-muted)]">
                No tasks queued right now. Log a submission or reflection to generate targets.
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                {nextTasks.map((task) => (
                  <li key={task.id} className="space-y-1.5 px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <WorkoutActionBadge action={task.action_type} />
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        Tier {task.priority_tier}
                      </span>
                    </div>
                    <p className="text-sm font-medium">
                      {task.problem_id ? (
                        <Link
                          href={`/problems/${task.problem_id}`}
                          className="hover:text-[var(--accent)] hover:underline"
                        >
                          {task.problem_title ?? task.problem_slug}
                        </Link>
                      ) : (
                        task.concept_name
                      )}
                    </p>
                    <p className="line-clamp-2 text-xs text-[var(--text-muted)]">{task.reason}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="active-mistakes-heading" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2
                id="active-mistakes-heading"
                className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text)]"
              >
                <WarningOctagon size={15} className="text-[var(--danger)]" aria-hidden="true" />
                <span>Recurring mistakes</span>
              </h2>
              <Link
                href="/mistakes"
                className="text-xs font-medium text-[var(--accent)] hover:underline"
              >
                View all
              </Link>
            </div>

            {profile.active_mistake_patterns.length === 0 ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-xs text-[var(--text-muted)]">
                No active recurring mistakes.
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                {profile.active_mistake_patterns.slice(0, 5).map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono font-medium">
                        {m.pattern_label || m.pattern_code}
                      </p>
                      <p className="font-mono text-[11px] text-[var(--text-muted)]">
                        {m.distinct_submission_count} submissions
                      </p>
                    </div>
                    <MistakeStatusBadge status={m.status} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
