"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api";
import type { AnalyticsResponse } from "@/types/api";

function BarRow({
  label,
  value,
  max,
  tone = "accent",
}: {
  label: string;
  value: number;
  max: number;
  tone?: "accent" | "ok" | "warn" | "danger" | "muted";
}) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const barColors: Record<string, string> = {
    accent: "bg-[var(--accent)]",
    ok: "bg-[var(--ok)]",
    warn: "bg-[var(--warn)]",
    danger: "bg-[var(--danger)]",
    muted: "bg-[var(--text-muted)]",
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-[var(--text)]">{label}</span>
        <span className="font-mono font-semibold tabular-nums">{value}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
        <div
          className={`h-full rounded-full transition-all ${barColors[tone]}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function AnalyticsPanel({
  accessToken,
  initialAnalytics,
}: {
  accessToken: string;
  initialAnalytics: AnalyticsResponse;
}) {
  const [data, setData] = useState<AnalyticsResponse>(initialAnalytics);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function selectWindow(days: number) {
    setLoading(true);
    setError(null);
    try {
      const fresh = await apiFetch<AnalyticsResponse>(
        `/api/v1/analytics?window_days=${days}`,
        accessToken,
        { cache: "no-store" },
      );
      setData(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics.");
    } finally {
      setLoading(false);
    }
  }

  const problemTotal = Object.values(data.problem_status_counts).reduce((a, b) => a + b, 0);
  const conceptTotal = Object.values(data.concept_mastery_counts).reduce((a, b) => a + b, 0);
  const independenceTotal =
    (data.solve_independence_breakdown.independent_reflections ?? 0) +
    (data.solve_independence_breakdown.assisted_reflections ?? 0) +
    (data.solve_independence_breakdown.unreflected_accepted_submissions ?? 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5" role="group" aria-label="Time window selector">
          {[7, 30, 90].map((days) => (
            <button
              key={days}
              type="button"
              disabled={loading}
              aria-pressed={data.window_days === days}
              onClick={() => selectWindow(days)}
              className={`min-h-[34px] rounded-md border px-3 py-1 font-mono text-xs font-medium transition ${
                data.window_days === days
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              Last {days}d
            </button>
          ))}
        </div>
        <span className="font-mono text-xs text-[var(--text-muted)]">{data.timezone}</span>
      </div>

      {error ? (
        <p role="alert" className="text-xs font-medium text-[var(--danger)]">
          {error}
        </p>
      ) : null}

      {/* Square UI-inspired compact activity intensity strip from real daily_series */}
      {data.daily_series.length > 0 ? (
        <section
          aria-label="Activity intensity strip"
          className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--text)]">Activity pulse</span>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              {data.daily_series.length} active day(s)
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {data.daily_series.map((pt) => {
              const total = pt.submissions + pt.reflections;
              const intensity =
                total >= 5
                  ? "bg-[var(--accent)]"
                  : total >= 2
                    ? "bg-[var(--accent)]/60"
                    : "bg-[var(--accent)]/25";
              return (
                <div
                  key={pt.date}
                  title={`${pt.date}: ${pt.submissions} submission(s), ${pt.reflections} reflection(s)`}
                  className={`h-4 w-4 rounded-sm border border-[var(--border)] ${intensity}`}
                />
              );
            })}
          </div>
        </section>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section
          aria-labelledby="problem-status-dist-heading"
          className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <h2 id="problem-status-dist-heading" className="text-sm font-semibold">
            Problem activity
          </h2>
          <div className="space-y-2">
            <BarRow label="Mastered" value={data.problem_status_counts.Mastered ?? 0} max={problemTotal} tone="ok" />
            <BarRow label="Solved" value={data.problem_status_counts.Solved ?? 0} max={problemTotal} tone="accent" />
            <BarRow label="Attempted" value={data.problem_status_counts.Attempted ?? 0} max={problemTotal} tone="warn" />
            <BarRow label="New" value={data.problem_status_counts.New ?? 0} max={problemTotal} tone="muted" />
          </div>
        </section>

        <section
          aria-labelledby="concept-mastery-dist-heading"
          className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <h2 id="concept-mastery-dist-heading" className="text-sm font-semibold">
            Concept mastery
          </h2>
          <div className="space-y-2">
            <BarRow label="Strong" value={data.concept_mastery_counts.strong ?? 0} max={conceptTotal} tone="ok" />
            <BarRow label="Proficient" value={data.concept_mastery_counts.proficient ?? 0} max={conceptTotal} tone="accent" />
            <BarRow label="Developing" value={data.concept_mastery_counts.developing ?? 0} max={conceptTotal} tone="warn" />
            <BarRow label="Weak" value={data.concept_mastery_counts.weak ?? 0} max={conceptTotal} tone="danger" />
            <BarRow
              label="Insufficient Evidence"
              value={data.concept_mastery_counts.insufficient_evidence ?? 0}
              max={conceptTotal}
              tone="muted"
            />
          </div>
        </section>

        <section
          aria-labelledby="independence-heading"
          className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <h2 id="independence-heading" className="text-sm font-semibold">
            Solve independence ({data.window_days}d)
          </h2>
          <div className="space-y-2">
            <BarRow
              label="Independent reflections"
              value={data.solve_independence_breakdown.independent_reflections ?? 0}
              max={independenceTotal}
              tone="ok"
            />
            <BarRow
              label="Assisted reflections"
              value={data.solve_independence_breakdown.assisted_reflections ?? 0}
              max={independenceTotal}
              tone="warn"
            />
            <BarRow
              label="Unreflected Accepted"
              value={data.solve_independence_breakdown.unreflected_accepted_submissions ?? 0}
              max={independenceTotal}
              tone="muted"
            />
          </div>
          <p className="font-mono text-[11px] text-[var(--text-muted)]">
            {data.solve_independence_breakdown.total_submissions ?? 0} submissions (
            {data.solve_independence_breakdown.accepted_submissions ?? 0} accepted)
          </p>
        </section>

        <section
          aria-labelledby="outcomes-mistakes-heading"
          className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <h2 id="outcomes-mistakes-heading" className="text-sm font-semibold">
            Workout outcomes &amp; mistakes
          </h2>
          <dl className="grid grid-cols-3 divide-x divide-[var(--border)] rounded-md border border-[var(--border)] bg-[var(--surface-muted)] text-xs">
            <div className="p-2.5">
              <dt className="text-[var(--text-muted)]">Completed</dt>
              <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[var(--ok)]">
                {data.recommendation_outcomes.completed ?? 0}
              </dd>
            </div>
            <div className="p-2.5">
              <dt className="text-[var(--text-muted)]">Deferred</dt>
              <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[var(--warn)]">
                {data.recommendation_outcomes.deferred ?? 0}
              </dd>
            </div>
            <div className="p-2.5">
              <dt className="text-[var(--text-muted)]">Skipped</dt>
              <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[var(--text-muted)]">
                {data.recommendation_outcomes.skipped ?? 0}
              </dd>
            </div>
          </dl>

          <dl className="grid grid-cols-5 gap-2 pt-1 text-center text-xs">
            {(
              [
                ["Observing", data.mistake_lifecycle_counts.observing ?? 0],
                ["Open", data.mistake_lifecycle_counts.open ?? 0],
                ["Improving", data.mistake_lifecycle_counts.improving ?? 0],
                ["Resolved", data.mistake_lifecycle_counts.resolved ?? 0],
                ["Reopened", data.mistake_lifecycle_counts.reopened ?? 0],
              ] as const
            ).map(([label, val]) => (
              <div key={label}>
                <dt className="text-[11px] text-[var(--text-muted)]">{label}</dt>
                <dd className="mt-0.5 font-mono font-semibold tabular-nums">{val}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      <section aria-labelledby="daily-activity-heading" className="space-y-2">
        <h2 id="daily-activity-heading" className="text-sm font-semibold">
          Daily activity log ({data.window_days}d)
        </h2>

        {data.daily_series.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            No submissions or reflections logged in this window.
          </p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="daily-activity-caption"
            className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface)]"
          >
            <table className="w-full border-collapse text-left text-xs">
              <caption id="daily-activity-caption" className="visually-hidden">
                Submissions, accepted verdicts, and reflections bucketed by {data.timezone}
              </caption>
              <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)]">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium text-[var(--text-muted)]">
                    Date
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium text-[var(--text-muted)]">
                    Submissions
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium text-[var(--text-muted)]">
                    Accepted
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium text-[var(--text-muted)]">
                    Reflections
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {data.daily_series.map((row) => (
                  <tr key={row.date} className="hover:bg-[var(--surface-muted)]/40">
                    <th scope="row" className="px-3 py-2 font-mono font-medium">
                      {row.date}
                    </th>
                    <td className="px-3 py-2 font-mono tabular-nums">{row.submissions}</td>
                    <td className="px-3 py-2 font-mono tabular-nums text-[var(--ok)]">
                      {row.accepted}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums text-[var(--accent)]">
                      {row.reflections}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
