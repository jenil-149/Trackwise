"use client";

import { ArrowRight, Eye, WarningOctagon } from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";
import { FormattedTimestamp } from "@/components/formatted-timestamp";
import { MistakeStatusBadge } from "@/components/status-badge";
import { InfoHint } from "@/components/ui/primitives";
import type { DetectedMistake, MistakeListResponse, MistakeStatus } from "@/types/api";

type FilterOption = "all" | Exclude<MistakeStatus, "observing">;

function MistakeCard({ mistake }: { mistake: DetectedMistake }) {
  const evidenceItems = mistake.evidence_entries as Array<{
    submission_id?: string;
    concept_key?: string;
    observed_evidence?: string;
    inferred_risk?: string;
    line_start?: number;
    line_end?: number;
  }>;
  const latestEvidence = evidenceItems[evidenceItems.length - 1];
  const practiceConcept =
    evidenceItems.find((ev) => typeof ev.concept_key === "string" && ev.concept_key.length > 0)
      ?.concept_key ?? null;

  return (
    <article className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[length:var(--text-base)] font-semibold text-[var(--text)]">
            {mistake.pattern_label ?? mistake.pattern_code}
          </h3>
          <p className="mt-0.5 text-[length:var(--text-xs)] text-[var(--text-muted)]">
            {mistake.pattern_category ? `${mistake.pattern_category} · ` : ""}
            <span className="font-mono">{mistake.pattern_code}</span>
          </p>
        </div>
        <MistakeStatusBadge status={mistake.status} />
      </div>

      {mistake.pattern_description ? (
        <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">
          {mistake.pattern_description}
        </p>
      ) : null}

      <dl className="grid grid-cols-2 gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-[length:var(--text-xs)] sm:grid-cols-4">
        <div>
          <dt className="text-[var(--text-muted)]">Affected submissions</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-[var(--text)]">
            {mistake.distinct_submission_count}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Total occurrences</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-[var(--text)]">
            {mistake.occurrence_count}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Clean streak</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-[var(--ok)]">
            {mistake.consecutive_clean_count}
          </dd>
        </div>
        <div>
          <dt className="flex items-center gap-1 text-[var(--text-muted)]">
            <span>Detection confidence</span>
            <InfoHint
              label="Detection confidence"
              text="Static rule confidence in identifying this structural pattern, separate from severity or self-confidence."
            />
          </dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-[var(--text)]">
            {Math.round(mistake.confidence * 100)}%
          </dd>
        </div>
      </dl>

      {latestEvidence?.observed_evidence ? (
        <p className="text-[length:var(--text-sm)] text-[var(--text)]">
          <span className="font-medium text-[var(--text-secondary)]">Latest finding: </span>
          {latestEvidence.observed_evidence}
        </p>
      ) : null}

      {evidenceItems.length > 0 ? (
        <details className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[length:var(--text-xs)]">
          <summary className="cursor-pointer font-medium text-[var(--text-secondary)] hover:text-[var(--text)]">
            View evidence ({evidenceItems.length})
          </summary>
          <ul className="mt-2 space-y-2">
            {evidenceItems.slice(-3).map((ev, idx) => (
              <li
                key={`${mistake.id}-ev-${idx}`}
                className="space-y-1 border-t border-[var(--border)] pt-2 first:border-t-0 first:pt-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-muted)]">
                  <span>
                    {ev.line_start
                      ? `Lines ${ev.line_start}${ev.line_end && ev.line_end !== ev.line_start ? `–${ev.line_end}` : ""}`
                      : "Code check"}
                  </span>
                  {ev.submission_id ? (
                    <Link
                      href={`/submissions/${ev.submission_id}`}
                      className="font-medium text-[var(--accent)] hover:underline"
                    >
                      Open submission
                    </Link>
                  ) : null}
                </div>
                {ev.observed_evidence ? (
                  <p className="text-[var(--text)]">{ev.observed_evidence}</p>
                ) : null}
                {ev.inferred_risk ? (
                  <p className="text-[var(--text-secondary)]">{ev.inferred_risk}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-[length:var(--text-xs)]">
        <span className="tabular-nums text-[var(--text-muted)]">
          Last seen <FormattedTimestamp iso={mistake.last_detected_at} mode="date" />
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href={
              practiceConcept
                ? `/problems?concept=${encodeURIComponent(practiceConcept)}`
                : "/workout"
            }
            className="font-medium text-[var(--text-secondary)] hover:text-[var(--text)] hover:underline"
          >
            Practice related
          </Link>
          <Link
            href={`/submissions/${mistake.latest_submission_id}`}
            className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline"
          >
            <span>Inspect submission</span>
            <ArrowRight size={12} aria-hidden="true" />
          </Link>
        </div>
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

  const counts = initialData.recurring.reduce<Record<string, number>>((acc, item) => {
    acc[item.status] = (acc[item.status] ?? 0) + 1;
    return acc;
  }, {});

  const filterButtons: Array<{ value: FilterOption; label: string }> = [
    { value: "all", label: `All (${initialData.total_recurring})` },
    { value: "open", label: `Open (${counts.open ?? 0})` },
    { value: "reopened", label: `Reopened (${counts.reopened ?? 0})` },
    { value: "improving", label: `Improving (${counts.improving ?? 0})` },
    { value: "resolved", label: `Resolved (${counts.resolved ?? 0})` },
  ];

  return (
    <div className="space-y-6 lg:space-y-8">
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
              Recurring mistake patterns
            </h2>
            <InfoHint
              label="Mistake lifecycle"
              text="Observing: 1 sighting. Open: >= 2 submissions. Improving: clean streak building. Resolved: sustained clean follow-ups. Reopened: pattern returned after resolution."
            />
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter recurring mistakes">
            {filterButtons.map((btn) => {
              const active = statusFilter === btn.value;
              return (
                <button
                  key={btn.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(btn.value)}
                  className={`min-h-[var(--control-sm)] rounded-[var(--radius-md)] border px-3 py-1.5 text-[length:var(--text-xs)] font-medium transition ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text)]"
                  }`}
                >
                  {btn.label}
                </button>
              );
            })}
          </div>
        </div>

        {visibleRecurring.length === 0 ? (
          <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
            <WarningOctagon
              size={24}
              className="mx-auto text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <p className="mt-2 text-[length:var(--text-sm)] font-medium text-[var(--text)]">
              No recurring mistake patterns in this state
            </p>
            <p className="mt-1 text-[length:var(--text-xs)] text-[var(--text-muted)]">
              Patterns promote beyond single sightings after appearing in at least 2 distinct
              submissions.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {visibleRecurring.map((mistake) => (
              <MistakeCard key={mistake.id} mistake={mistake} />
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-muted)]/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-[length:var(--text-base)] font-semibold text-[var(--text)]">
              <Eye size={16} aria-hidden="true" />
              <span>Observing ({initialData.total_observing})</span>
            </h2>
            <p className="mt-1 text-[length:var(--text-xs)] text-[var(--text-muted)]">
              Isolated first sightings stay here until confirmed by another submission.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowObserving((prev) => !prev)}
            className="min-h-[var(--control-sm)] rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--text)] hover:bg-[var(--surface-muted)]"
          >
            {showObserving ? "Hide single sightings" : "Show single sightings"}
          </button>
        </div>

        {showObserving ? (
          initialData.observing.length === 0 ? (
            <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
              No isolated sightings currently recorded.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 pt-2 lg:grid-cols-2">
              {initialData.observing.map((mistake) => (
                <MistakeCard key={mistake.id} mistake={mistake} />
              ))}
            </div>
          )
        ) : null}
      </section>
    </div>
  );
}
