"use client";

import {
  Brain,
  CheckCircle,
  SealCheck,
  WarningOctagon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityHeatmap } from "@/components/activity-heatmap";
import {
  ConceptMasteryBadge,
  MistakeStatusBadge,
} from "@/components/status-badge";
import { EmptyState, InfoHint, MetricStrip } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type {
  AnalyticsResponse,
  LearnerProfileResponse,
  MasteryState,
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
    accent: "bg-[linear-gradient(90deg,var(--primary)_0%,var(--link)_100%)]",
    ok: "bg-[linear-gradient(90deg,#6dd58c_0%,var(--ok)_100%)]",
    warn: "bg-[linear-gradient(90deg,#fdd663_0%,var(--warn)_100%)]",
    danger: "bg-[linear-gradient(90deg,#f28b82_0%,var(--danger)_100%)]",
    muted: "bg-[var(--ink-icon)]/45",
  };
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[13px]">
        <span className="text-[var(--ink-muted)]">{label}</span>
        <span className="font-[540] tabular-nums text-[var(--ink)]">{value}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-chip)]">
        <div
          className={`h-full rounded-full transition-all duration-300 ${colors[tone]}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function DashboardPanel({
  accessToken,
  profile,
  analytics: initialAnalytics,
}: {
  accessToken?: string;
  profile: LearnerProfileResponse;
  analytics?: AnalyticsResponse | null;
}) {
  const [showAllConcepts, setShowAllConcepts] = useState(false);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(initialAnalytics ?? null);
  const [windowDays, setWindowDays] = useState<number>(initialAnalytics?.window_days ?? 365);
  const [windowBusy, setWindowBusy] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const windowCacheRef = useRef<Map<number, AnalyticsResponse>>(
    new Map(initialAnalytics ? [[initialAnalytics.window_days, initialAnalytics]] : []),
  );
  const lastTokenRef = useRef<string | undefined>(accessToken);

  useEffect(() => {
    if (lastTokenRef.current !== accessToken) {
      windowCacheRef.current.clear();
      lastTokenRef.current = accessToken;
    }
    if (initialAnalytics) {
      windowCacheRef.current.set(initialAnalytics.window_days, initialAnalytics);
    }
  }, [accessToken, initialAnalytics]);

  async function selectWindow(days: number) {
    const cached = windowCacheRef.current.get(days);
    if (cached) {
      setWindowDays(days);
      setAnalytics(cached);
      return;
    }
    if (!accessToken) {
      setWindowDays(days);
      return;
    }
    setWindowBusy(true);
    try {
      const next = await apiFetch<AnalyticsResponse>(
        `/api/v1/analytics?window_days=${days}`,
        accessToken,
        { cache: "no-store" },
      );
      windowCacheRef.current.set(days, next);
      setWindowDays(days);
      setAnalytics(next);
    } catch {
      // Keep previous snapshot and active window button cleanly if window refresh fails.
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
      icon: CheckCircle,
      iconWrap: "bg-[linear-gradient(135deg,var(--ok-soft),transparent)] text-[var(--ok)]",
      cardGlow: "bg-[linear-gradient(160deg,var(--surface)_45%,color-mix(in_oklab,var(--ok)_6%,var(--surface))_100%)]",
      toneClass: "text-[var(--ink)]",
    },
    {
      label: "Mastered",
      value: String(profile.mastered_problem_count),
      icon: SealCheck,
      iconWrap: "bg-[linear-gradient(135deg,var(--brand-soft),var(--glow))] text-[var(--link)]",
      cardGlow: "bg-[linear-gradient(160deg,var(--surface)_45%,color-mix(in_oklab,var(--primary)_16%,var(--surface))_100%)]",
      toneClass: "text-[var(--ink)]",
    },
    {
      label: "Proficient concepts",
      value: `${profile.proficient_count + profile.strong_count} / ${profile.concepts.length}`,
      icon: Brain,
      iconWrap: "bg-[linear-gradient(135deg,var(--brand-soft),transparent)] text-[var(--link)]",
      cardGlow: "bg-[linear-gradient(160deg,var(--surface)_45%,color-mix(in_oklab,var(--link)_6%,var(--surface))_100%)]",
      toneClass: "text-[var(--ink)]",
    },
    {
      label: "Active mistakes",
      value: String(profile.active_mistake_patterns.length),
      icon: WarningOctagon,
      iconWrap:
        profile.active_mistake_patterns.length > 0
          ? "bg-[linear-gradient(135deg,var(--danger-soft),transparent)] text-[var(--danger)]"
          : "bg-[var(--surface-chip)] text-[var(--ink-muted)]",
      cardGlow:
        profile.active_mistake_patterns.length > 0
          ? "bg-[linear-gradient(160deg,var(--surface)_45%,color-mix(in_oklab,var(--danger)_6%,var(--surface))_100%)]"
          : "bg-[var(--surface)]",
      toneClass:
        profile.active_mistake_patterns.length > 0
          ? "text-[var(--danger)]"
          : "text-[var(--ink)]",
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

            <dl className="grid grid-cols-2 gap-3.5 xl:col-span-4">
              {summaryStats.map((stat) => {
                const StatIcon = stat.icon;
                return (
                  <div
                    key={stat.label}
                    className={`tw-card flex flex-col justify-between p-5 hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)] ${stat.cardGlow}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <dt className="text-[13px] leading-[17px] text-[var(--ink-muted)]">
                        {stat.label}
                      </dt>
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${stat.iconWrap}`}
                      >
                        <StatIcon size={17} weight="fill" aria-hidden="true" />
                      </span>
                    </div>
                    <dd
                      className={`mt-3 text-[28px] leading-[34px] font-[350] tracking-[-0.01em] tabular-nums ${stat.toneClass}`}
                    >
                      {stat.value}
                    </dd>
                  </div>
                );
              })}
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
          items={summaryStats.map((stat) => ({
            label: stat.label,
            value: stat.value,
            tone:
              stat.label === "Problems solved"
                ? "accent"
                : stat.label === "Mastered"
                  ? "ok"
                  : stat.label === "Active mistakes" && profile.active_mistake_patterns.length > 0
                    ? "danger"
                    : "default",
          }))}
        />
      )}

      {/* 3. Concept mastery (2-column structured grid) */}
      <section aria-labelledby="concepts-list-heading" className="space-y-3.5">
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
              className="tw-link-dotted text-[13px] font-[500]"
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
                className="tw-pill-primary inline-flex min-h-[36px] items-center px-4 text-[13px]"
              >
                Open catalogue
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {visibleConcepts.map((c) => {
              const confPct =
                c.confidence !== null && c.confidence !== undefined
                  ? `${Math.round(c.confidence * 100)}%`
                  : "—";
              const barWidth = masteryPercent(c.mastery_state, c.confidence);
              const barTone =
                c.mastery_state === "weak"
                  ? "bg-[linear-gradient(90deg,#f28b82_0%,var(--danger)_100%)]"
                  : c.mastery_state === "developing"
                    ? "bg-[linear-gradient(90deg,#fdd663_0%,var(--warn)_100%)]"
                    : c.mastery_state === "insufficient_evidence"
                      ? "bg-[var(--ink-icon)]/30"
                      : "bg-[linear-gradient(90deg,var(--primary)_0%,var(--link)_100%)]";

              return (
                <div
                  key={c.concept_id}
                  className="tw-card flex flex-col justify-between gap-3 px-5 py-4 text-[14px] hover:-translate-y-0.5 hover:shadow-[var(--shadow-elevated)]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="min-w-0 space-y-1">
                      <Link
                        href={`/dashboard/concepts/${c.concept_key}`}
                        className="tw-card-title text-[var(--ink)] hover:text-[var(--link)] hover:underline"
                      >
                        {c.concept_name}
                      </Link>
                      <p className="text-[12.5px] tabular-nums text-[var(--ink-muted)]">
                        {c.verified_evidence_count} verified check(s) · {c.distinct_problem_count}{" "}
                        problem(s) · Confidence {confPct}
                      </p>
                      {c.unreflected_accepted_count > 0 &&
                      c.mastery_state === "insufficient_evidence" ? (
                        <span className="inline-flex rounded-full bg-[var(--warn-soft)] px-2.5 py-0.5 text-[12px] text-[var(--warn)]">
                          {c.unreflected_accepted_count} accepted attempt(s) awaiting reflection
                        </span>
                      ) : null}
                    </div>

                    <ConceptMasteryBadge state={c.mastery_state} />
                  </div>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-chip)]">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${barTone}`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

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
            <div className="flex items-center gap-1.5 rounded-full bg-[var(--surface-chip)] p-1" role="group" aria-label="Analytics window">
              {[7, 30, 90, 365].map((days) => (
                <button
                  key={days}
                  type="button"
                  disabled={windowBusy}
                  aria-pressed={windowDays === days}
                  onClick={() => void selectWindow(days)}
                  className={`min-h-[32px] rounded-full px-3.5 py-1 text-[13px] font-[500] transition ${
                    windowDays === days
                      ? "bg-[var(--primary)] text-[var(--on-primary)]"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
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
              className="tw-card space-y-3 p-5"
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
              className="tw-card space-y-3 p-5"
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
              className="tw-card space-y-3 p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3
                  id="independence-heading"
                  className="text-[length:var(--text-base)] font-semibold text-[var(--text)]"
                >
                  Learning independence
                </h3>
                {independentRate !== null ? (
                  <span className="text-[length:var(--text-xs)] font-semibold tabular-nums text-[var(--brand-strong)]">
                    {independentRate}% independent
                  </span>
                ) : null}
              </div>
              <div className="space-y-2.5">
                <BreakdownBar
                  label="Independently explained"
                  value={independentSolved}
                  max={independenceTotal}
                  tone="accent"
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
            </section>
          </div>
        </section>
      ) : null}

      {/* 5. Mistake statistics */}
      <section aria-labelledby="active-mistakes-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="active-mistakes-heading"
              className="flex items-center gap-2 text-[17px] font-[500] text-[var(--ink)]"
            >
              <WarningOctagon size={18} className="text-[var(--danger)]" aria-hidden="true" />
              <span>Mistake trends &amp; active patterns</span>
            </h2>
            <Link
              href="/mistakes"
              className="tw-link-dotted text-[13px] font-[500]"
            >
              View all
            </Link>
          </div>

          {analytics &&
          ((analytics.mistake_lifecycle_counts.open ?? 0) > 0 ||
            (analytics.mistake_lifecycle_counts.improving ?? 0) > 0 ||
            (analytics.mistake_lifecycle_counts.resolved ?? 0) > 0 ||
            (analytics.mistake_lifecycle_counts.reopened ?? 0) > 0) ? (
            <dl className="tw-card grid grid-cols-4 gap-2 p-4 text-center text-[13px]">
              <div>
                <dt className="text-[var(--text-muted)]">Recurring</dt>
                <dd className="font-semibold tabular-nums text-[var(--danger)]">
                  {analytics.mistake_lifecycle_counts.open ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Improving</dt>
                <dd className="font-semibold tabular-nums text-[var(--brand-strong)]">
                  {analytics.mistake_lifecycle_counts.improving ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Resolved</dt>
                <dd className="font-semibold tabular-nums text-[var(--text-secondary)]">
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
            <div className="tw-card p-5 text-[14px] text-[var(--ink-muted)]">
              No active recurring mistake patterns. Isolated sightings remain in Observing until
              repeated across multiple submissions.
            </div>
          ) : (
            <ul className="tw-card divide-y divide-[var(--border)] overflow-hidden">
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
                      className="text-[13px] font-[500] text-[var(--link)] hover:underline"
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
  );
}
