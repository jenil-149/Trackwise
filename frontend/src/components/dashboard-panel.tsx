"use client";

import { ArrowRight, Brain, CheckCircle, WarningOctagon } from "@phosphor-icons/react";
import Link from "next/link";
import { ConceptMasteryBadge, MistakeStatusBadge } from "@/components/status-badge";
import type { LearnerProfileResponse, MasteryState } from "@/types/api";

const ORDER: Record<MasteryState, number> = {
  weak: 0,
  developing: 1,
  insufficient_evidence: 2,
  proficient: 3,
  strong: 4,
};

export function DashboardPanel({ profile }: { profile: LearnerProfileResponse }) {
  const sortedConcepts = [...profile.concepts].sort(
    (a, b) => ORDER[a.mastery_state] - ORDER[b.mastery_state] || a.concept_name.localeCompare(b.concept_name),
  );

  const summaryRows: Array<{ label: string; count: number; note: string }> = [
    {
      label: "Weak",
      count: profile.weak_count,
      note: "Needs targeted reinforcement or active mistake resolution",
    },
    {
      label: "Developing",
      count: profile.developing_count,
      note: "Verified solves started; needs more distinct problems",
    },
    {
      label: "Proficient",
      count: profile.proficient_count,
      note: "Consistent independent execution across multiple problems",
    },
    {
      label: "Strong",
      count: profile.strong_count,
      note: "High confidence across recent verified attempts",
    },
    {
      label: "Insufficient Evidence",
      count: profile.insufficient_evidence_count,
      note: "Unreflected or sparse history; kept ungraded intentionally",
    },
  ];

  return (
    <div className="space-y-8">
      <section
        aria-label="Mastery and problem overview"
        className="grid grid-cols-1 gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 md:grid-cols-4"
      >
        <div className="space-y-1">
          <p className="text-xs font-medium text-[var(--text-muted)]">Solved problems</p>
          <p className="font-mono text-2xl font-semibold tabular-nums">
            {profile.solved_problem_count}
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">
            Accepted verdict recorded without verified mastery yet
          </p>
        </div>

        <div className="space-y-1">
          <p className="text-xs font-medium text-[var(--text-muted)]">Mastered problems</p>
          <p className="font-mono text-2xl font-semibold tabular-nums text-[var(--ok)]">
            {profile.mastered_problem_count}
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">
            Accepted + independent reflection + no active mistake regression
          </p>
        </div>

        <div className="space-y-1">
          <p className="text-xs font-medium text-[var(--text-muted)]">Proficient / Strong concepts</p>
          <p className="font-mono text-2xl font-semibold tabular-nums text-[var(--accent)]">
            {profile.proficient_count + profile.strong_count} / {profile.concepts.length}
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">
            Tracked separately from individual problem completion
          </p>
        </div>

        <div className="space-y-1">
          <p className="text-xs font-medium text-[var(--text-muted)]">Active mistake patterns</p>
          <p className="font-mono text-2xl font-semibold tabular-nums text-[var(--danger)]">
            {profile.active_mistake_patterns.length}
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">
            Recurring patterns across 2+ distinct submissions
          </p>
        </div>
      </section>

      <section aria-labelledby="distribution-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="distribution-heading" className="text-lg font-semibold">
            Concept mastery distribution
          </h2>
          <Link
            href="/workout"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent)] hover:underline"
          >
            <span>Open adaptive workout</span>
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
        <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          {summaryRows.map((row) => (
            <div
              key={row.label}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
            >
              <div>
                <p className="font-medium">{row.label}</p>
                <p className="text-xs text-[var(--text-muted)]">{row.note}</p>
              </div>
              <span className="font-mono text-base font-semibold tabular-nums">{row.count}</span>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="concepts-list-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="concepts-list-heading" className="text-lg font-semibold">
            Canonical concept mastery
          </h2>
          <span className="text-xs text-[var(--text-muted)]">
            Imported Accepted alone stays Insufficient Evidence until reflected
          </span>
        </div>

        {sortedConcepts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-8 text-center">
            <Brain size={28} className="mx-auto text-[var(--text-muted)]" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium">No concept data loaded yet</p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Log a submission or reflection to initialize your deterministic concept profile.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {sortedConcepts.map((c) => (
              <article
                key={c.concept_id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold">
                        <Link
                          href={`/dashboard/concepts/${c.concept_key}`}
                          className="hover:text-[var(--accent)] hover:underline"
                        >
                          {c.concept_name}
                        </Link>
                      </h3>
                      <p className="text-xs text-[var(--text-muted)]">
                        {c.mapped_problem_count} mapped problem(s)
                      </p>
                    </div>
                    <ConceptMasteryBadge state={c.mastery_state} />
                  </div>

                  <dl className="grid grid-cols-3 gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-2.5 text-xs">
                    <div>
                      <dt className="text-[11px] text-[var(--text-muted)]">Verified</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {c.verified_evidence_count}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[var(--text-muted)]">Unreflected AC</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {c.unreflected_accepted_count}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[var(--text-muted)]">Confidence</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        {c.confidence !== null && c.confidence !== undefined
                          ? `${Math.round(c.confidence * 100)}%`
                          : "N/A"}
                      </dd>
                    </div>
                  </dl>

                  {c.unreflected_accepted_count > 0 &&
                  c.mastery_state === "insufficient_evidence" ? (
                    <p className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                      <CheckCircle size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                      <span>
                        {c.unreflected_accepted_count} accepted attempt(s) awaiting reflection
                      </span>
                    </p>
                  ) : null}
                </div>

                <div className="flex items-center justify-between border-t border-[var(--border)] pt-2.5 text-xs">
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {c.distinct_problem_count} problem(s) practiced
                  </span>
                  <Link
                    href={`/dashboard/concepts/${c.concept_key}`}
                    className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                  >
                    <span>Evidence history</span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {profile.active_mistake_patterns.length > 0 ? (
        <section aria-labelledby="active-mistakes-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="active-mistakes-heading" className="flex items-center gap-2 text-lg font-semibold">
              <WarningOctagon size={18} className="text-[var(--danger)]" aria-hidden="true" />
              <span>Active recurring mistake patterns</span>
            </h2>
            <Link href="/mistakes" className="text-xs font-medium text-[var(--accent)] hover:underline">
              Inspect all mistakes
            </Link>
          </div>
          <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            {profile.active_mistake_patterns.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div>
                  <p className="font-mono text-xs font-semibold">{m.pattern_label || m.pattern_code}</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    Seen in {m.distinct_submission_count} distinct submission(s)
                  </p>
                </div>
                <MistakeStatusBadge status={m.status} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
