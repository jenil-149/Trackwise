"use client";

import { Eye, WarningOctagon } from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";
import { FormattedTimestamp } from "@/components/formatted-timestamp";
import { MistakeStatusBadge } from "@/components/status-badge";
import type { DetectedMistake, MistakeListResponse, MistakeStatus } from "@/types/api";

type FilterOption = "all" | Exclude<MistakeStatus, "observing">;

function MistakeCard({ mistake }: { mistake: DetectedMistake }) {
  const latestEvidence = mistake.evidence_entries[mistake.evidence_entries.length - 1] as
    | { observed_evidence?: string; submission_id?: string }
    | undefined;

  return (
    <article className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">
            {mistake.pattern_label ?? mistake.pattern_code}
          </h3>
          <p className="mt-0.5 font-mono text-xs text-[var(--text-muted)]">
            {mistake.pattern_code}
            {mistake.pattern_category ? ` · ${mistake.pattern_category}` : ""}
          </p>
        </div>
        <MistakeStatusBadge status={mistake.status} />
      </div>

      {mistake.pattern_description ? (
        <p className="text-xs text-[var(--text-muted)]">{mistake.pattern_description}</p>
      ) : null}

      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-[var(--text-muted)]">Distinct submissions</dt>
          <dd className="mt-0.5 font-mono font-semibold tabular-nums">
            {mistake.distinct_submission_count}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Total sightings</dt>
          <dd className="mt-0.5 font-mono font-semibold tabular-nums">
            {mistake.occurrence_count}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Clean streak</dt>
          <dd className="mt-0.5 font-mono font-semibold tabular-nums">
            {mistake.consecutive_clean_count}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Confidence</dt>
          <dd className="mt-0.5 font-mono font-semibold tabular-nums">
            {Math.round(mistake.confidence * 100)}%
          </dd>
        </div>
      </dl>

      {latestEvidence?.observed_evidence ? (
        <p className="text-xs text-[var(--text)]">
          <span className="font-medium">Latest evidence: </span>
          {latestEvidence.observed_evidence}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-xs">
        <span className="font-mono tabular-nums text-[var(--text-muted)]">
          Last seen <FormattedTimestamp iso={mistake.last_detected_at} mode="date" />
        </span>
        <Link
          href={`/submissions/${mistake.latest_submission_id}`}
          className="font-medium text-[var(--accent)] hover:underline"
        >
          Inspect latest submission
        </Link>
      </div>
    </article>
  );
}

export function MistakeHistoryPanel({ initialData }: { initialData: MistakeListResponse }) {
  const [statusFilter, setStatusFilter] = useState<FilterOption>("all");
  const [showObserving, setShowObserving] = useState(false);

  const visibleRecurring =
    statusFilter === "all"
      ? initialData.recurring
      : initialData.recurring.filter((m) => m.status === statusFilter);

  const filterButtons: Array<{ value: FilterOption; label: string }> = [
    { value: "all", label: `All recurring (${initialData.total_recurring})` },
    { value: "open", label: "Open" },
    { value: "reopened", label: "Reopened" },
    { value: "improving", label: "Improving" },
    { value: "resolved", label: "Resolved" },
  ];

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Recurring mistake patterns</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter recurring mistakes">
            {filterButtons.map((btn) => {
              const active = statusFilter === btn.value;
              return (
                <button
                  key={btn.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(btn.value)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  {btn.label}
                </button>
              );
            })}
          </div>
        </div>

        {visibleRecurring.length === 0 ? (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
            <WarningOctagon
              size={24}
              className="mx-auto text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <p className="mt-2 text-sm font-medium">No recurring mistake patterns in this state</p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Patterns only become recurring when repeated evidence appears across at least 2
              distinct submissions.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {visibleRecurring.map((mistake) => (
              <MistakeCard key={mistake.id} mistake={mistake} />
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Eye size={16} aria-hidden="true" />
              <span>Single sightings (Observing: {initialData.total_observing})</span>
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              One isolated sighting is tracked silently here and is never promoted to a recurring
              learner weakness without repeated evidence.
            </p>
          </div>
          {initialData.observing.length > 0 ? (
            <button
              type="button"
              aria-expanded={showObserving}
              onClick={() => setShowObserving((prev) => !prev)}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-muted)]"
            >
              {showObserving ? "Hide single sightings" : "Show single sightings"}
            </button>
          ) : null}
        </div>

        {showObserving && initialData.observing.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 pt-2 lg:grid-cols-2">
            {initialData.observing.map((mistake) => (
              <MistakeCard key={mistake.id} mistake={mistake} />
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}
