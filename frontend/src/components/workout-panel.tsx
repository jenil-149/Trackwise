"use client";

import {
  ArrowSquareOut,
  Check,
  ClockCountdown,
  FastForward,
  Plus,
  SkipForward,
  X,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { WorkoutActionBadge } from "@/components/status-badge";
import { EmptyState, InfoHint, MetricStrip } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import {
  CONFIDENCE_RUBRIC,
  type IndependenceStatus,
  type PracticeEventResponse,
  type RecommendationItem,
  type WorkoutResponse,
} from "@/types/api";

function computeDaysOverdue(scheduledIso: string): number {
  const scheduled = new Date(`${scheduledIso}T00:00:00`);
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.floor((todayMidnight.getTime() - scheduled.getTime()) / 86_400_000);
  return Math.max(0, diffDays);
}

function formatDueDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function WorkoutPanel({
  accessToken,
  initialWorkout,
}: {
  accessToken: string;
  initialWorkout: WorkoutResponse;
}) {
  const reflectHeadingId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [workout, setWorkout] = useState<WorkoutResponse>(initialWorkout);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pullBusy, setPullBusy] = useState(false);
  const [showAllBacklog, setShowAllBacklog] = useState(false);

  const [completeTarget, setCompleteTarget] = useState<RecommendationItem | null>(null);
  const [independence, setIndependence] = useState<IndependenceStatus>("independent");
  const [confidenceScore, setConfidenceScore] = useState(4);
  const [hintsUsed, setHintsUsed] = useState(0);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function refreshWorkout() {
    const fresh = await apiFetch<WorkoutResponse>("/api/v1/workout", accessToken, {
      cache: "no-store",
    });
    setWorkout(fresh);
  }

  async function handleSkip(rec: RecommendationItem) {
    setBusyId(rec.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await apiFetch<RecommendationItem>(`/api/v1/recommendations/${rec.id}/skip`, accessToken, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await refreshWorkout();
      setStatusMessage("Skipped for now. History preserved.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to skip task.");
    } finally {
      setBusyId(null);
    }
  }

  function openCompleteDialog(rec: RecommendationItem) {
    setCompleteTarget(rec);
    setIndependence("independent");
    setConfidenceScore(4);
    setHintsUsed(0);
    dialogRef.current?.showModal();
  }

  function closeCompleteDialog() {
    dialogRef.current?.close();
    setCompleteTarget(null);
  }

  async function submitComplete(e: React.FormEvent) {
    e.preventDefault();
    if (!completeTarget) return;
    setBusyId(completeTarget.id);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      let practiceEventId: string | null = null;
      if (completeTarget.problem_id) {
        const practiceEvent = await apiFetch<PracticeEventResponse>(
          "/api/v1/practice-events",
          accessToken,
          {
            method: "POST",
            body: JSON.stringify({
              problem_id: completeTarget.problem_id,
              independence_status: independence,
              confidence_score: confidenceScore,
              hints_used_count: independence === "independent" ? 0 : hintsUsed,
            }),
          },
        );
        practiceEventId = practiceEvent.id;
      }

      await apiFetch<RecommendationItem>(
        `/api/v1/recommendations/${completeTarget.id}/complete`,
        accessToken,
        {
          method: "POST",
          body: JSON.stringify({ practice_event_id: practiceEventId }),
        },
      );
      closeCompleteDialog();
      await refreshWorkout();
      setStatusMessage("Completion and reflection recorded.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to complete task.");
    } finally {
      setBusyId(null);
    }
  }

  async function handlePullExtra() {
    setPullBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const updated = await apiFetch<WorkoutResponse>(
        "/api/v1/recommendations/pull",
        accessToken,
        {
          method: "POST",
          body: JSON.stringify({ count: 1 }),
        },
      );
      setWorkout(updated);
      setStatusMessage("Added 1 overdue problem to today's queue.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to pull task.");
    } finally {
      setPullBusy(false);
    }
  }

  function renderTaskRow(rec: RecommendationItem, isBacklog: boolean) {
    const busy = busyId === rec.id;
    const overdueDays = isBacklog ? computeDaysOverdue(rec.scheduled_for_date) : 0;
    const title = rec.problem_title ?? rec.problem_slug ?? rec.concept_name ?? "Recommended problem";
    const metaParts = [
      rec.concept_name,
      rec.problem_difficulty && rec.problem_difficulty !== "Unknown"
        ? rec.problem_difficulty
        : null,
      isBacklog && overdueDays > 0
        ? `${overdueDays}d overdue`
        : `Due ${formatDueDate(rec.scheduled_for_date)}`,
    ].filter(Boolean);

    return (
      <div
        key={rec.id}
        className="flex flex-col justify-between gap-4 px-5 py-4 transition hover:bg-[var(--surface-muted)]/60 md:flex-row md:items-center"
      >
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-[length:var(--text-xs)]">
            <WorkoutActionBadge action={rec.action_type} />
            <span className="font-medium tabular-nums text-[var(--text-muted)]">
              Priority tier {rec.priority_tier}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline gap-2.5">
            <h3 className="text-[length:var(--text-base)] font-semibold text-[var(--text)]">
              {rec.problem_id ? (
                <Link
                  href={`/problems/${rec.problem_id}`}
                  className="hover:text-[var(--accent)] hover:underline"
                >
                  {title}
                </Link>
              ) : (
                title
              )}
            </h3>
            <span className="text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
              {metaParts.join(" · ")}
            </span>
          </div>

          <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">{rec.reason}</p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {rec.external_url ? (
            <a
              href={rec.external_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--text)] hover:bg-[var(--surface-muted)]"
            >
              <span>Solve on LeetCode</span>
              <ArrowSquareOut size={14} aria-hidden="true" />
            </a>
          ) : rec.problem_id ? (
            <Link
              href={`/problems/${rec.problem_id}`}
              className="inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--text)] hover:bg-[var(--surface-muted)]"
            >
              <span>Open problem</span>
            </Link>
          ) : null}

          <button
            type="button"
            disabled={busy}
            onClick={() => openCompleteDialog(rec)}
            aria-label={`Mark ${title} completed`}
            className="inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-3 py-1.5 text-[length:var(--text-xs)] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <Check size={14} weight="bold" aria-hidden="true" />
            <span>Complete</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => handleSkip(rec)}
            className="inline-flex min-h-[var(--control-sm)] items-center gap-1 rounded-[var(--radius-md)] px-2.5 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] disabled:opacity-50"
          >
            <SkipForward size={14} aria-hidden="true" />
            <span>Skip</span>
          </button>
        </div>
      </div>
    );
  }

  const visibleBacklog = showAllBacklog
    ? workout.overdue_backlog
    : workout.overdue_backlog.slice(0, 2);

  return (
    <div className="space-y-6 lg:space-y-8">
      <MetricStrip
        items={[
          { label: "Daily capacity", value: workout.daily_workload_limit, tone: "default" },
          { label: "Due today", value: workout.due_today_count, tone: "accent" },
          { label: "Completed today", value: workout.completed_today_count, tone: "ok" },
          {
            label: "Overdue backlog",
            value: workout.overdue_count,
            tone: workout.overdue_count > 0 ? "warn" : "default",
          },
        ]}
      />

      {statusMessage ? (
        <p role="status" className="text-[length:var(--text-sm)] font-medium text-[var(--ok)]">
          {statusMessage}
        </p>
      ) : null}
      {errorMessage ? (
        <p role="alert" className="text-[length:var(--text-sm)] font-medium text-[var(--danger)]">
          {errorMessage}
        </p>
      ) : null}

      <section aria-labelledby="due-today-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2
              id="due-today-heading"
              className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
            >
              Today&apos;s queue
            </h2>
            <InfoHint
              label="Queue schedule"
              text="Daily capacity limits today's active queue separately from older overdue items."
            />
          </div>
          <span className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
            Schedule timezone: {workout.timezone}
          </span>
        </div>

        {workout.due_today.length === 0 ? (
          <EmptyState
            icon={<ClockCountdown size={24} aria-hidden="true" />}
            title={workout.empty_state_message ?? "Today's active queue is clear."}
          />
        ) : (
          <div className="divide-y divide-[var(--border)] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]">
            {workout.due_today.map((rec) => renderTaskRow(rec, false))}
          </div>
        )}
      </section>

      <details
        className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="Overdue backlog"
      >
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-[length:var(--text-base)] font-semibold text-[var(--text)]">
            <FastForward size={16} className="text-[var(--warn)]" aria-hidden="true" />
            <span>Overdue backlog ({workout.overdue_count})</span>
          </span>
          <span className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
            {workout.overdue_count > 0 ? "Expand to review or pull into today" : "None overdue"}
          </span>
        </summary>

        <div className="mt-4 space-y-3">
          {workout.overdue_count > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={pullBusy}
                onClick={handlePullExtra}
                className="inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-3 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--text)] hover:bg-[var(--surface-elevated)] disabled:opacity-50"
              >
                <Plus size={14} aria-hidden="true" />
                <span>{pullBusy ? "Pulling..." : "Pull 1 task into today"}</span>
              </button>

              {workout.overdue_backlog.length > 2 ? (
                <button
                  type="button"
                  onClick={() => setShowAllBacklog((prev) => !prev)}
                  className="text-[length:var(--text-xs)] font-medium text-[var(--accent)] hover:underline"
                >
                  {showAllBacklog
                    ? "Show fewer"
                    : `View all (${workout.overdue_backlog.length})`}
                </button>
              ) : null}
            </div>
          ) : null}

          {visibleBacklog.length === 0 ? (
            <p className="text-[length:var(--text-sm)] text-[var(--text-muted)]">
              No overdue tasks in your backlog.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)]">
              {visibleBacklog.map((rec) => renderTaskRow(rec, true))}
            </div>
          )}
        </div>
      </details>

      <dialog
        ref={dialogRef}
        aria-labelledby={reflectHeadingId}
        className="m-auto w-full max-w-md rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-elevated)] p-6 text-[var(--text)] shadow-xl backdrop:bg-black/60"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id={reflectHeadingId} className="text-[length:var(--text-lg)] font-semibold">
            Record completion &amp; reflection
          </h2>
          <button
            type="button"
            aria-label="Close completion dialog"
            onClick={closeCompleteDialog}
            className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={submitComplete} className="mt-4 space-y-4">
          <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">
            {completeTarget?.problem_title ?? "Practice task"}
          </p>

          <div className="space-y-1.5">
            <label htmlFor="complete-independence" className="block text-[length:var(--text-xs)] font-medium">
              How did you solve it?
            </label>
            <select
              id="complete-independence"
              value={independence}
              onChange={(e) => setIndependence(e.target.value as IndependenceStatus)}
              className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[length:var(--text-sm)] text-[var(--text)]"
            >
              <option value="independent">Independent (no hints or solution)</option>
              <option value="hint_assisted">Hint-assisted</option>
              <option value="solution_assisted">Viewed solution / editorial</option>
              <option value="external_help">External help</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="complete-confidence" className="block text-[length:var(--text-xs)] font-medium">
              Confidence ({CONFIDENCE_RUBRIC[confidenceScore]?.label})
            </label>
            <select
              id="complete-confidence"
              value={confidenceScore}
              onChange={(e) => setConfidenceScore(Number(e.target.value))}
              className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[length:var(--text-sm)] text-[var(--text)]"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {CONFIDENCE_RUBRIC[n].label} — {CONFIDENCE_RUBRIC[n].meaning}
                </option>
              ))}
            </select>
          </div>

          {independence !== "independent" ? (
            <div className="space-y-1.5">
              <label htmlFor="complete-hints" className="block text-[length:var(--text-xs)] font-medium">
                Hints used
              </label>
              <input
                id="complete-hints"
                type="number"
                min={0}
                max={20}
                value={hintsUsed}
                onChange={(e) => setHintsUsed(Math.max(0, Number(e.target.value) || 0))}
                className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[length:var(--text-sm)] text-[var(--text)]"
              />
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={closeCompleteDialog}
              className="min-h-[var(--control-sm)] rounded-[var(--radius-md)] border border-[var(--border)] px-3.5 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)] hover:text-[var(--text)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId !== null}
              className="min-h-[var(--control-sm)] rounded-[var(--radius-md)] bg-[var(--accent)] px-4 text-[length:var(--text-xs)] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {busyId ? "Saving..." : "Save & complete"}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
