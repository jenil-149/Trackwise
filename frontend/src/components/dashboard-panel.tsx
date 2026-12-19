"use client";

import { ArrowSquareOut, Brain, ChartLineUp, Fire, WarningOctagon } from "@phosphor-icons/react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ActivityHeatmap } from "@/components/activity-heatmap";
import {
  ConceptMasteryBadge,
  MistakeStatusBadge,
  WorkoutActionBadge,
} from "@/components/status-badge";
import { EmptyState, InfoHint, MetricStrip } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type {
  AnalyticsDailyPoint,
  AnalyticsResponse,
  LearnerProfileResponse,
  MasteryState,
  WorkoutResponse,
} from "@/types/api";

const ORDER: Record<MasteryState, number> = {
  weak: 0,
  developing: 1,
  insufficient_evidence: 2,
  proficient: 3,
  strong: 4,
};

function masteryPercent(state: MasteryState, confidence?: number | null): number {
  if (state === "insufficient_evidence") return 8;
  if (typeof confidence === "number") return Math.max(12, Math.min(100, Math.round(confidence * 100)));
  if (state === "weak") return 25;
  if (state === "developing") return 55;
  if (state === "proficient") return 80;
  return 95;
}

function BreakdownBar({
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
  const colors: Record<string, string> = {
    accent: "bg-[var(--accent)]",
    ok: "bg-[var(--ok)]",
    warn: "bg-[var(--warn)]",
    danger: "bg-[var(--danger)]",
    muted: "bg-[var(--text-muted)]",
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[length:var(--text-xs)]">
        <span className="text-[var(--text-secondary)]">{label}</span>
        <span className="font-semibold tabular-nums text-[var(--text)]">{value}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-muted)]">
        <div
          className={`h-full rounded-full ${colors[tone]}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function LearningTrendsChart({ dailySeries }: { dailySeries: AnalyticsDailyPoint[] }) {
  const [hovered, setHovered] = useState<AnalyticsDailyPoint | null>(null);
  const points = useMemo(() => {
    const sorted = [...dailySeries].sort((a, b) => a.date.localeCompare(b.date));
    return sorted.slice(-14);
  }, [dailySeries]);

  const maxTotal = useMemo(() => {
    let m = 1;
    for (const pt of points) {
      const sum = pt.submissions + pt.reflections;
      if (sum > m) m = sum;
    }
    return m;
  }, [points]);

  if (points.length === 0) {
    return (
      <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
        No activity points recorded in the selected window yet.
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex min-h-[18px] items-center justify-between text-[length:var(--text-xs)] text-[var(--text-muted)]">
        <span>
          {hovered
            ? `${hovered.date}: ${hovered.accepted} accepted, ${hovered.submissions} submissions, ${hovered.reflections} reflections`
            : `Latest ${points.length} active day(s)`}
        </span>
        <span className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-xs bg-[var(--accent)]" aria-hidden="true" />
            Accepted
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-xs bg-[var(--ok)]" aria-hidden="true" />
            Reflections
          </span>
        </span>
      </div>

      <svg
        viewBox={`0 0 ${Math.max(220, points.length * 22)} 92`}
        role="img"
        aria-label="Submissions and reflections trend chart"
        className="h-24 w-full overflow-visible"
      >
        <line x1="0" y1="74" x2={Math.max(220, points.length * 22)} y2="74" stroke="var(--border)" strokeWidth="1" />
        {points.map((pt, idx) => {
          const x = idx * 22 + 4;
          const total = pt.submissions + pt.reflections;
          const subH = Math.round((pt.submissions / maxTotal) * 64);
          const refH = Math.round((pt.reflections / maxTotal) * 64);
          const accH = Math.round((pt.accepted / maxTotal) * 64);
          return (
            <g
              key={pt.date}
              tabIndex={0}
              onMouseEnter={() => setHovered(pt)}
              onFocus={() => setHovered(pt)}
              onMouseLeave={() => setHovered(null)}
              aria-label={`${pt.date}: ${pt.submissions} submissions, ${pt.accepted} accepted, ${pt.reflections} reflections`}
              className="cursor-pointer outline-none"
            >
              <title>
                {`${pt.date}: ${pt.accepted} accepted, ${pt.submissions} submissions, ${pt.reflections} reflections`}
              </title>
              {total > 0 ? (
                <>
                  <rect
                    x={x}
                    y={74 - subH}
                    width="7"
                    height={Math.max(2, subH)}
                    rx="1.5"
                    fill="var(--text-muted)"
                    opacity="0.45"
                  />
                  {accH > 0 ? (
                    <rect
                      x={x}
                      y={74 - accH}
                      width="7"
                      height={Math.max(2, accH)}
                      rx="1.5"
                      fill="var(--accent)"
                    />
                  ) : null}
                  {refH > 0 ? (
                    <rect
                      x={x + 9}
                      y={74 - refH}
                      width="6"
                      height={Math.max(2, refH)}
                      rx="1.5"
                      fill="var(--ok)"
                    />
                  ) : null}
                </>
              ) : (
                <rect x={x} y="72" width="14" height="2" rx="1" fill="var(--border)" />
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function DashboardPanel({
  accessToken,
  profile,
  workout,
  analytics: initialAnalytics,
}: {
  accessToken?: string;
  profile: LearnerProfileResponse;
  workout?: WorkoutResponse | null;
  analytics?: AnalyticsResponse | null;
}) {
  const [showAllConcepts, setShowAllConcepts] = useState(false);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(initialAnalytics ?? null);
  const [windowDays, setWindowDays] = useState<number>(initialAnalytics?.window_days ?? 365);
  const [windowBusy, setWindowBusy] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  async function selectWindow(days: number) {
    setWindowDays(days);
    if (!accessToken) return;
    setWindowBusy(true);
    try {
      const next = await apiFetch<AnalyticsResponse>(
        `/api/v1/analytics?window_days=${days}`,
        accessToken,
        { cache: "no-store" },
      );
      setAnalytics(next);
    } catch {
      // Keep previous snapshot cleanly if window refresh fails.
    } finally {
      setWindowBusy(false);
    }
  }

  const sortedConcepts = [...profile.concepts].sort(
    (a, b) =>
      ORDER[a.mastery_state] - ORDER[b.mastery_state] ||
      a.concept_name.localeCompare(b.concept_name),
  );
  const visibleConcepts = showAllConcepts ? sortedConcepts : sortedConcepts.slice(0, 6);
  const nextTasks = workout?.due_today.slice(0, 3) ?? [];

  const independentSolved = analytics?.solve_independence_breakdown.independent_reflections ?? 0;
  const assistedSolved = analytics?.solve_independence_breakdown.assisted_reflections ?? 0;
  const unreflectedAccepted =
    analytics?.solve_independence_breakdown.unreflected_accepted_submissions ?? 0;
  const independenceTotal = independentSolved + assistedSolved + unreflectedAccepted;
  const independentRate =
    independenceTotal > 0 ? Math.round((independentSolved / independenceTotal) * 100) : null;

  const solvedCount =
    (analytics?.problem_status_counts.Solved ?? 0) +
    (analytics?.problem_status_counts.Mastered ?? 0);
  const attemptedCount = analytics?.problem_status_counts.Attempted ?? 0;
  const notAttemptedCount = analytics?.problem_status_counts.New ?? 0;
  const problemTotal = solvedCount + attemptedCount + notAttemptedCount;

  const conceptTotal =
    (analytics?.concept_mastery_counts.strong ?? profile.strong_count) +
    (analytics?.concept_mastery_counts.proficient ?? profile.proficient_count) +
    (analytics?.concept_mastery_counts.developing ?? profile.developing_count) +
    (analytics?.concept_mastery_counts.weak ?? profile.weak_count) +
    (analytics?.concept_mastery_counts.insufficient_evidence ?? profile.insufficient_evidence_count);

  const selectedDayData = useMemo(() => {
    if (!selectedDate || !analytics?.daily_series) return null;
    return analytics.daily_series.find((pt) => pt.date === selectedDate) ?? {
      date: selectedDate,
      submissions: 0,
      accepted: 0,
      reflections: 0,
    };
  }, [selectedDate, analytics]);

  const summaryStats = [
    {
      label: "Problems solved",
      value: String(profile.solved_problem_count),
      toneClass: "text-[var(--accent)]",
    },
    {
      label: "Mastered",
      value: String(profile.mastered_problem_count),
      toneClass: "text-[var(--ok)]",
    },
    {
      label: "Proficient concepts",
      value: `${profile.proficient_count + profile.strong_count} / ${profile.concepts.length}`,
      toneClass: "text-[var(--text)]",
    },
    {
      label: "Active mistakes",
      value: String(profile.active_mistake_patterns.length),
      toneClass:
        profile.active_mistake_patterns.length > 0
          ? "text-[var(--danger)]"
          : "text-[var(--text)]",
    },
  ];

  return (
    <div className="space-y-6 lg:space-y-8">
      {/* 1 & 2. Annual heatmap paired beside 2x2 Key Statistics */}
      {analytics ? (
        <div className="space-y-2">
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 xl:items-stretch">
            <div className="min-w-0 xl:col-span-8">
              <ActivityHeatmap
                dailySeries={analytics.daily_series}
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
              />
            </div>

            <dl className="grid grid-cols-2 gap-3 xl:col-span-4">
              {summaryStats.map((stat) => (
                <div
                  key={stat.label}
                  className="flex flex-col justify-between rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
                >
                  <dt className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
                    {stat.label}
                  </dt>
                  <dd
                    className={`mt-2 font-mono text-[length:var(--text-2xl)] font-bold tracking-[-0.02em] tabular-nums ${stat.toneClass}`}
                  >
                    {stat.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          {selectedDayData ? (
            <p className="text-[length:var(--text-xs)] text-[var(--text-secondary)]">
              Selected {selectedDayData.date}: {selectedDayData.submissions} submission(s) (
              {selectedDayData.accepted} accepted), {selectedDayData.reflections} reflection(s).
            </p>
          ) : null}
        </div>
      ) : (
        <MetricStrip
          items={[
            { label: "Problems solved", value: profile.solved_problem_count, tone: "accent" },
            { label: "Mastered", value: profile.mastered_problem_count, tone: "ok" },
            {
              label: "Proficient concepts",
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
      )}

      {/* 3. Concept mastery and Next Practice */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section aria-labelledby="concepts-list-heading" className="space-y-3 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2
                id="concepts-list-heading"
                className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
              >
                Concept mastery
              </h2>
              <InfoHint
                label="Concept mastery"
                text="Insufficient evidence means too few verified reflections or checks exist yet—never equate Accepted alone with mastery."
              />
            </div>

            {sortedConcepts.length > 6 ? (
              <button
                type="button"
                onClick={() => setShowAllConcepts((prev) => !prev)}
                className="text-[length:var(--text-xs)] font-medium text-[var(--accent)] hover:underline"
              >
                {showAllConcepts ? "Show top 6" : `View all (${sortedConcepts.length})`}
              </button>
            ) : null}
          </div>

          {visibleConcepts.length === 0 ? (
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
            <div className="divide-y divide-[var(--border)] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]">
              {visibleConcepts.map((c) => {
                const confPct =
                  c.confidence !== null && c.confidence !== undefined
                    ? `${Math.round(c.confidence * 100)}%`
                    : "—";
                const barWidth = masteryPercent(c.mastery_state, c.confidence);
                const barTone =
                  c.mastery_state === "weak"
                    ? "bg-[var(--danger)]"
                    : c.mastery_state === "developing"
                      ? "bg-[var(--warn)]"
                      : c.mastery_state === "insufficient_evidence"
                        ? "bg-[var(--text-muted)]/40"
                        : "bg-[var(--ok)]";

                return (
                  <div
                    key={c.concept_id}
                    className="space-y-2 px-5 py-3.5 text-[length:var(--text-sm)] transition hover:bg-[var(--surface-muted)]/60"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/dashboard/concepts/${c.concept_key}`}
                            className="font-semibold text-[var(--text)] hover:text-[var(--accent)] hover:underline"
                          >
                            {c.concept_name}
                          </Link>
                          {c.unreflected_accepted_count > 0 &&
                          c.mastery_state === "insufficient_evidence" ? (
                            <span className="text-[length:var(--text-xs)] text-[var(--warn)]">
                              {c.unreflected_accepted_count} accepted attempt(s) awaiting reflection
                            </span>
                          ) : null}
                        </div>
                        <p className="text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
                          {c.verified_evidence_count} verified check(s) · {c.distinct_problem_count}{" "}
                          problem(s) · Confidence {confPct}
                        </p>
                      </div>

                      <ConceptMasteryBadge state={c.mastery_state} />
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                      <div
                        className={`h-full rounded-full ${barTone}`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section aria-labelledby="next-practice-heading" className="space-y-3 xl:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="next-practice-heading"
              className="flex items-center gap-1.5 text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
            >
              <Fire size={18} className="text-[var(--accent)]" aria-hidden="true" />
              <span>Next practice</span>
            </h2>
            <Link
              href="/workout"
              className="text-[length:var(--text-xs)] font-medium text-[var(--accent)] hover:underline"
            >
              Open workout queue
            </Link>
          </div>

          {nextTasks.length === 0 ? (
            <EmptyState
              title="No tasks queued right now"
              action={
                <Link
                  href="/problems"
                  className="text-[length:var(--text-xs)] font-medium text-[var(--accent)] hover:underline"
                >
                  Browse problems to log practice
                </Link>
              }
            />
          ) : (
            <ul className="divide-y divide-[var(--border)] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]">
              {nextTasks.map((task) => (
                <li key={task.id} className="space-y-2 px-5 py-4">
                  <div className="flex items-center justify-between gap-2 text-[length:var(--text-xs)]">
                    <WorkoutActionBadge action={task.action_type} />
                    <span className="font-medium tabular-nums text-[var(--text-muted)]">
                      {task.concept_name ? `${task.concept_name} · ` : ""}Tier {task.priority_tier}
                    </span>
                  </div>

                  <p className="text-[length:var(--text-base)] font-semibold text-[var(--text)]">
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

                  <p className="line-clamp-2 text-[length:var(--text-sm)] text-[var(--text-secondary)]">
                    {task.reason}
                  </p>

                  <div className="flex flex-wrap items-center gap-3 pt-1 text-[length:var(--text-xs)]">
                    {task.external_url ? (
                      <a
                        href={task.external_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline"
                      >
                        <span>Solve on LeetCode</span>
                        <ArrowSquareOut size={13} aria-hidden="true" />
                      </a>
                    ) : null}
                    {task.problem_id ? (
                      <Link
                        href={`/problems/${task.problem_id}`}
                        className="font-medium text-[var(--text-secondary)] hover:text-[var(--text)] hover:underline"
                      >
                        Practice &amp; reflect
                      </Link>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* 4. Problem activity, Concept distribution & Learning independence */}
      {analytics ? (
        <section aria-labelledby="analytics-section-heading" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              id="analytics-section-heading"
              className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
            >
              Learning analytics
            </h2>
            <div className="flex items-center gap-1.5" role="group" aria-label="Analytics window">
              {[7, 30, 90, 365].map((days) => (
                <button
                  key={days}
                  type="button"
                  disabled={windowBusy}
                  aria-pressed={windowDays === days}
                  onClick={() => void selectWindow(days)}
                  className={`min-h-[var(--control-sm)] rounded-[var(--radius-md)] border px-2.5 py-1 text-[length:var(--text-xs)] font-medium transition ${
                    windowDays === days
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text)]"
                  }`}
                >
                  {days === 365 ? "1Y" : `${days}d`}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            <section
              aria-labelledby="problem-activity-heading"
              className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-5"
            >
              <h3
                id="problem-activity-heading"
                className="text-[length:var(--text-base)] font-semibold text-[var(--text)]"
              >
                Problem activity
              </h3>
              <div className="space-y-2.5">
                <BreakdownBar label="Solved" value={solvedCount} max={problemTotal} tone="accent" />
                <BreakdownBar
                  label="Attempted but unsolved"
                  value={attemptedCount}
                  max={problemTotal}
                  tone="warn"
                />
                <BreakdownBar
                  label="Not attempted"
                  value={notAttemptedCount}
                  max={problemTotal}
                  tone="muted"
                />
              </div>
            </section>

            <section
              aria-labelledby="concept-dist-heading"
              className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-5"
            >
              <h3
                id="concept-dist-heading"
                className="text-[length:var(--text-base)] font-semibold text-[var(--text)]"
              >
                Concept distribution
              </h3>
              <div className="space-y-2">
                <BreakdownBar
                  label="Strong"
                  value={analytics.concept_mastery_counts.strong ?? 0}
                  max={conceptTotal}
                  tone="ok"
                />
                <BreakdownBar
                  label="Proficient"
                  value={analytics.concept_mastery_counts.proficient ?? 0}
                  max={conceptTotal}
                  tone="accent"
                />
                <BreakdownBar
                  label="Developing"
                  value={analytics.concept_mastery_counts.developing ?? 0}
                  max={conceptTotal}
                  tone="warn"
                />
                <BreakdownBar
                  label="Weak"
                  value={analytics.concept_mastery_counts.weak ?? 0}
                  max={conceptTotal}
                  tone="danger"
                />
                <BreakdownBar
                  label="Insufficient evidence"
                  value={analytics.concept_mastery_counts.insufficient_evidence ?? 0}
                  max={conceptTotal}
                  tone="muted"
                />
              </div>
            </section>

            <section
              aria-labelledby="independence-heading"
              className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3
                  id="independence-heading"
                  className="text-[length:var(--text-base)] font-semibold text-[var(--text)]"
                >
                  Learning independence
                </h3>
                {independentRate !== null ? (
                  <span className="text-[length:var(--text-xs)] font-semibold tabular-nums text-[var(--ok)]">
                    {independentRate}% independent
                  </span>
                ) : null}
              </div>
              <div className="space-y-2.5">
                <BreakdownBar
                  label="Independently explained"
                  value={independentSolved}
                  max={independenceTotal}
                  tone="ok"
                />
                <BreakdownBar
                  label="Hint-assisted solutions"
                  value={assistedSolved}
                  max={independenceTotal}
                  tone="warn"
                />
                <BreakdownBar
                  label="Accepted without reflection"
                  value={unreflectedAccepted}
                  max={independenceTotal}
                  tone="muted"
                />
              </div>
              <p className="text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
                {analytics.solve_independence_breakdown.total_submissions ?? 0} submission(s) (
                {analytics.solve_independence_breakdown.accepted_submissions ?? 0} accepted) ·{" "}
                {analytics.recommendation_outcomes.completed ?? 0} workout tasks completed
              </p>
            </section>
          </div>
        </section>
      ) : null}

      {/* 5. Learning trends and Mistake statistics */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section aria-labelledby="learning-trends-heading" className="space-y-3 xl:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="learning-trends-heading"
              className="flex items-center gap-1.5 text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
            >
              <ChartLineUp size={18} className="text-[var(--accent)]" aria-hidden="true" />
              <span>Learning trends</span>
            </h2>
            <span className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
              Window: {windowDays === 365 ? "1Y" : `${windowDays}d`}
            </span>
          </div>

          <div className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-5">
            {analytics ? (
              <LearningTrendsChart dailySeries={analytics.daily_series} />
            ) : (
              <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
                Activity trend history will appear once analytics load.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
              <span>
                Developing or stronger concepts:{" "}
                <strong className="tabular-nums text-[var(--text)]">
                  {profile.developing_count + profile.proficient_count + profile.strong_count}
                </strong>
              </span>
              {analytics ? (
                <details className="text-[length:var(--text-xs)]">
                  <summary className="cursor-pointer font-medium text-[var(--accent)] hover:underline">
                    Recent daily totals ({analytics.daily_series.length})
                  </summary>
                  <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-[var(--text-secondary)]">
                    {[...analytics.daily_series]
                      .sort((a, b) => b.date.localeCompare(a.date))
                      .slice(0, 10)
                      .map((row) => (
                        <li key={row.date} className="flex justify-between gap-4 tabular-nums">
                          <span>{row.date}</span>
                          <span>
                            {row.accepted}/{row.submissions} accepted · {row.reflections} reflections
                          </span>
                        </li>
                      ))}
                  </ul>
                </details>
              ) : null}
            </div>
          </div>
        </section>

        <section aria-labelledby="active-mistakes-heading" className="space-y-3 xl:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="active-mistakes-heading"
              className="flex items-center gap-1.5 text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
            >
              <WarningOctagon size={18} className="text-[var(--danger)]" aria-hidden="true" />
              <span>Mistake trends &amp; active patterns</span>
            </h2>
            <Link
              href="/mistakes"
              className="text-[length:var(--text-xs)] font-medium text-[var(--accent)] hover:underline"
            >
              View all
            </Link>
          </div>

          {analytics ? (
            <dl className="grid grid-cols-4 gap-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3 text-center text-[length:var(--text-xs)]">
              <div>
                <dt className="text-[var(--text-muted)]">Recurring</dt>
                <dd className="font-semibold tabular-nums text-[var(--danger)]">
                  {analytics.mistake_lifecycle_counts.open ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Improving</dt>
                <dd className="font-semibold tabular-nums text-[var(--warn)]">
                  {analytics.mistake_lifecycle_counts.improving ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Resolved</dt>
                <dd className="font-semibold tabular-nums text-[var(--ok)]">
                  {analytics.mistake_lifecycle_counts.resolved ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Reopened</dt>
                <dd className="font-semibold tabular-nums text-[var(--text)]">
                  {analytics.mistake_lifecycle_counts.reopened ?? 0}
                </dd>
              </div>
            </dl>
          ) : null}

          {profile.active_mistake_patterns.length === 0 ? (
            <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-5 text-[length:var(--text-sm)] text-[var(--text-muted)]">
              No active recurring mistake patterns. Isolated sightings remain in Observing until
              repeated across multiple submissions.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]">
              {profile.active_mistake_patterns.slice(0, 4).map((m) => (
                <li
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-[length:var(--text-sm)] font-semibold text-[var(--text)]">
                      {m.pattern_label ?? m.pattern_code}
                    </p>
                    <p className="line-clamp-1 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
                      {m.occurrence_count} occurrence(s)
                      {m.pattern_description ? ` — ${m.pattern_description}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <MistakeStatusBadge status={m.status} />
                    <Link
                      href={`/submissions/${m.latest_submission_id}`}
                      className="text-[length:var(--text-xs)] font-medium text-[var(--accent)] hover:underline"
                    >
                      Review
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
