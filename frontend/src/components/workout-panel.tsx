"use client";

import {
  ArrowRight,
  CalendarBlank,
  CheckCircle,
  ClockCountdown,
  FastForward,
  Play,
  Plus,
  SkipForward,
  X,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { WorkoutActionBadge } from "@/components/status-badge";
import { apiFetch } from "@/lib/api";
import type { RecommendationItem, WorkoutResponse } from "@/types/api";

function defaultDeferDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 2);
  return d.toISOString().slice(0, 10);
}

function todayDateIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function WorkoutPanel({
  accessToken,
  initialWorkout,
}: {
  accessToken: string;
  initialWorkout: WorkoutResponse;
}) {
  const deferHeadingId = useId();
  const deferInputId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [workout, setWorkout] = useState<WorkoutResponse>(initialWorkout);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pullBusy, setPullBusy] = useState(false);
  const [deferTarget, setDeferTarget] = useState<RecommendationItem | null>(null);
  const [deferDate, setDeferDate] = useState(defaultDeferDate);
  const [deferNotes, setDeferNotes] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function refreshWorkout() {
    const fresh = await apiFetch<WorkoutResponse>("/api/v1/workout", accessToken, {
      cache: "no-store",
    });
    setWorkout(fresh);
  }

  async function handleAction(
    rec: RecommendationItem,
    action: "start" | "complete" | "skip",
  ) {
    setBusyId(rec.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await apiFetch<RecommendationItem>(`/api/v1/recommendations/${rec.id}/${action}`, accessToken, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await refreshWorkout();
      setStatusMessage(
        action === "start"
          ? "Task marked in progress."
          : action === "complete"
            ? "Task completed and recorded."
            : "Task skipped.",
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : `Failed to ${action} task.`);
    } finally {
      setBusyId(null);
    }
  }

  function openDeferDialog(rec: RecommendationItem) {
    setDeferTarget(rec);
    setDeferDate(defaultDeferDate());
    setDeferNotes("");
    dialogRef.current?.showModal();
  }

  function closeDeferDialog() {
    dialogRef.current?.close();
    setDeferTarget(null);
  }

  async function submitDefer(e: React.FormEvent) {
    e.preventDefault();
    if (!deferTarget) return;
    setBusyId(deferTarget.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await apiFetch<RecommendationItem>(
        `/api/v1/recommendations/${deferTarget.id}/defer`,
        accessToken,
        {
          method: "POST",
          body: JSON.stringify({
            defer_until: deferDate,
            notes: deferNotes.trim() || null,
          }),
        },
      );
      closeDeferDialog();
      await refreshWorkout();
      setStatusMessage(`Task deferred until ${deferDate}. Original due timestamp preserved.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to defer task.");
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
      setStatusMessage("Pulled next backlog item into today's workout.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to pull extra task.");
    } finally {
      setPullBusy(false);
    }
  }

  function renderTaskCard(rec: RecommendationItem, isBacklog: boolean) {
    const busy = busyId === rec.id;
    return (
      <article
        key={rec.id}
        className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <WorkoutActionBadge action={rec.action_type} />
              <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                Tier {rec.priority_tier}
              </span>
              {rec.is_exploratory ? (
                <span className="rounded border border-amber-600/30 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-[var(--warn)]">
                  Exploratory
                </span>
              ) : null}
              {rec.manual_pulled ? (
                <span className="rounded border border-teal-600/30 bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                  Manual pull
                </span>
              ) : null}
              {rec.status === "in_progress" ? (
                <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                  In progress
                </span>
              ) : null}
            </div>
            <h3 className="text-base font-semibold">
              {rec.problem_id ? (
                <Link
                  href={`/problems/${rec.problem_id}`}
                  className="hover:text-[var(--accent)] hover:underline"
                >
                  {rec.problem_title ?? rec.problem_slug ?? "Recommended problem"}
                </Link>
              ) : (
                rec.concept_name ?? "Concept practice"
              )}
            </h3>
            <p className="font-mono text-xs text-[var(--text-muted)]">
              {rec.concept_name ? `${rec.concept_name} · ` : ""}
              {rec.problem_difficulty ? `${rec.problem_difficulty} · ` : ""}
              Scheduled {rec.scheduled_for_date}
            </p>
          </div>

          {rec.problem_id ? (
            <Link
              href={`/problems/${rec.problem_id}`}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-muted)]"
            >
              <span>Open problem</span>
              <ArrowRight size={13} aria-hidden="true" />
            </Link>
          ) : null}
        </div>

        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-xs">
          <p className="font-medium text-[var(--text)]">Why recommended</p>
          <p className="mt-0.5 text-[var(--text-muted)]">{rec.reason}</p>
          {rec.evidence_refs.length > 0 ? (
            <p className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
              Evidence: {rec.evidence_refs.slice(0, 3).join(", ")}
            </p>
          ) : null}
        </div>

        {!isBacklog ? (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {rec.status !== "in_progress" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleAction(rec, "start")}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:opacity-90 disabled:opacity-50"
              >
                <Play size={13} aria-hidden="true" />
                <span>Start</span>
              </button>
            ) : null}
            <button
              type="button"
              disabled={busy}
              onClick={() => handleAction(rec, "complete")}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50"
            >
              <CheckCircle size={13} aria-hidden="true" />
              <span>Complete</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => openDeferDialog(rec)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-50"
            >
              <CalendarBlank size={13} aria-hidden="true" />
              <span>Defer</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleAction(rec, "skip")}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--danger)] disabled:opacity-50"
            >
              <SkipForward size={13} aria-hidden="true" />
              <span>Skip</span>
            </button>
          </div>
        ) : null}
      </article>
    );
  }

  return (
    <div className="space-y-6">
      <section
        aria-label="Daily workload metrics"
        className="grid grid-cols-2 gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-4"
      >
        <div>
          <p className="text-xs text-[var(--text-muted)]">Due today</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums">
            {workout.due_today_count}
          </p>
        </div>
        <div>
          <p className="text-xs text-[var(--text-muted)]">Completed today</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[var(--ok)]">
            {workout.completed_today_count}
          </p>
        </div>
        <div>
          <p className="text-xs text-[var(--text-muted)]">Daily workload limit</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums">
            {workout.daily_workload_limit}
          </p>
        </div>
        <div>
          <p className="text-xs text-[var(--text-muted)]">Overdue backlog</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[var(--warn)]">
            {workout.overdue_count}
          </p>
        </div>
      </section>

      {statusMessage ? (
        <p role="status" className="text-xs font-medium text-[var(--ok)]">
          {statusMessage}
        </p>
      ) : null}
      {errorMessage ? (
        <p role="alert" className="text-xs font-medium text-[var(--danger)]">
          {errorMessage}
        </p>
      ) : null}

      <section aria-labelledby="due-today-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="due-today-heading" className="text-lg font-semibold">
            Today&apos;s adaptive queue
          </h2>
          <span className="font-mono text-xs text-[var(--text-muted)]">
            Timezone: {workout.timezone}
          </span>
        </div>

        {workout.due_today.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-8 text-center">
            <ClockCountdown size={28} className="mx-auto text-[var(--text-muted)]" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium">Today&apos;s active queue is clear</p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {workout.empty_state_message ??
                "All scheduled workload tasks for today are handled."}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {workout.due_today.map((rec) => renderTaskCard(rec, false))}
          </div>
        )}
      </section>

      <section aria-labelledby="backlog-heading" className="space-y-3 border-t border-[var(--border)] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="backlog-heading" className="flex items-center gap-2 text-lg font-semibold">
              <FastForward size={18} className="text-[var(--warn)]" aria-hidden="true" />
              <span>Overdue backlog ({workout.overdue_count})</span>
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Tasks beyond your daily workload limit stay visible here so overdue reviews are never
              silently dropped.
            </p>
          </div>

          {workout.overdue_count > 0 ? (
            <button
              type="button"
              disabled={pullBusy}
              onClick={handlePullExtra}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
            >
              <Plus size={14} aria-hidden="true" />
              <span>{pullBusy ? "Pulling..." : "Pull 1 task into today"}</span>
            </button>
          ) : null}
        </div>

        {workout.overdue_backlog.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">No overflow tasks in your backlog.</p>
        ) : (
          <div className="space-y-3">
            {workout.overdue_backlog.map((rec) => renderTaskCard(rec, true))}
          </div>
        )}
      </section>

      <dialog
        ref={dialogRef}
        aria-labelledby={deferHeadingId}
        className="m-auto w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 text-[var(--text)] shadow-xl backdrop:bg-black/60"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id={deferHeadingId} className="text-base font-semibold">
            Defer practice task
          </h2>
          <button
            type="button"
            aria-label="Close defer dialog"
            onClick={closeDeferDialog}
            className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={submitDefer} className="mt-4 space-y-4">
          <p className="text-xs text-[var(--text-muted)]">
            Shifts the scheduled workout date only. Your original due timestamp stays preserved for
            spaced-repetition tracking.
          </p>

          <div className="space-y-1.5">
            <label htmlFor={deferInputId} className="block text-xs font-medium">
              Resume date
            </label>
            <input
              id={deferInputId}
              type="date"
              required
              min={todayDateIso()}
              value={deferDate}
              onChange={(e) => setDeferDate(e.target.value)}
              className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1.5 font-mono text-xs text-[var(--text)]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="defer-notes" className="block text-xs font-medium">
              Note (optional)
            </label>
            <input
              id="defer-notes"
              type="text"
              maxLength={300}
              value={deferNotes}
              onChange={(e) => setDeferNotes(e.target.value)}
              placeholder="Busy with interviews until Friday"
              className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1.5 text-xs text-[var(--text)]"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={closeDeferDialog}
              className="min-h-[38px] rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId !== null}
              className="min-h-[38px] rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50"
            >
              Confirm defer
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
