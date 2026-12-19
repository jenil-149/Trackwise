"use client";

import {
  CheckCircle,
  LockKey,
  Prohibit,
  Sparkle,
  ThumbsDown,
  ThumbsUp,
  WarningCircle,
} from "@phosphor-icons/react";
import { useId, useState } from "react";
import { ApiError, apiFetch } from "@/lib/api";
import type {
  FeedbackLabelItem,
  FeedbackLabelValue,
  FeedbackTargetType,
  LlmFeedbackItem,
  SubmissionAnalysis,
} from "@/types/api";

export function LlmFeedbackPanel({
  accessToken,
  submissionId,
  latestAnalysis,
  sourceCode,
  llmEnabled,
  initialItems,
  feedbackMap,
  busyFeedbackKey,
  onFeedback,
}: {
  accessToken: string;
  submissionId: string;
  latestAnalysis: SubmissionAnalysis | null;
  sourceCode: string;
  llmEnabled: boolean;
  initialItems: LlmFeedbackItem[];
  feedbackMap: Record<string, FeedbackLabelItem>;
  busyFeedbackKey: string | null;
  onFeedback: (
    targetType: FeedbackTargetType,
    targetId: string,
    findingKey: string,
    label: FeedbackLabelValue,
  ) => void;
}) {
  const consentId = useId();
  const [items, setItems] = useState<LlmFeedbackItem[]>(initialItems);
  const [consentChecked, setConsentChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflictMismatch, setConflictMismatch] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeFeedback = items.find(
    (item) => item.status === "succeeded" && item.analysis_id === latestAnalysis?.id,
  ) ?? items.find((item) => item.status === "succeeded") ?? null;

  async function handleRequestLlm(forceRefresh = false) {
    if (!latestAnalysis) {
      setError("Run code analysis first.");
      return;
    }
    if (!sourceCode.trim()) {
      setError("Paste source code in the editor before requesting mentor guidance.");
      return;
    }
    if (!consentChecked) {
      setError("Confirm consent before requesting advisory mentor guidance.");
      return;
    }

    setBusy(true);
    setConflictMismatch(false);
    setError(null);
    setNotice(null);
    try {
      const created = await apiFetch<LlmFeedbackItem>(
        `/api/v1/submissions/${submissionId}/analyse-llm`,
        accessToken,
        {
          method: "POST",
          body: JSON.stringify({
            analysis_id: latestAnalysis.id,
            source_code: sourceCode,
            consent_confirmed: true,
            force_refresh: forceRefresh,
          }),
        },
      );
      setItems((prev) => [created, ...prev.filter((row) => row.id !== created.id)]);
      setNotice(
        created.cached
          ? "Loaded saved mentor guidance for this code snapshot."
          : "Mentor guidance ready. Concept mastery scores remain separate.",
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictMismatch(true);
      }
      setError(err instanceof Error ? err.message : "Mentor guidance request failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Ask Mentor advisory code guidance"
      className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkle size={16} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
            <h3 className="text-base font-semibold">Ask Mentor</h3>
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Get advisory readability, complexity, and edge-case guidance on your code.
          </p>
        </div>
        <span className="rounded-md border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
          {llmEnabled ? "Mentor ready" : "Mentor unavailable"}
        </span>
      </div>

      {!llmEnabled ? (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-xs text-[var(--text-muted)]">
          AI guidance is currently unavailable on this server. Local code analysis continues to
          work normally.
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3.5">
          <div className="flex items-start gap-2.5 text-xs text-[var(--text-muted)]">
            <LockKey size={15} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <p>
              Code in your editor, problem title, verdict, and structural summary are sent for AI
              guidance when you click Get guidance. Source code is never persisted.
            </p>
          </div>

          <label htmlFor={consentId} className="flex cursor-pointer items-start gap-2.5 text-xs">
            <input
              id={consentId}
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[var(--border)] accent-[var(--accent)]"
            />
            <span className="text-[var(--text)]">
              I consent to sending the current code snippet for advisory mentor guidance.
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || !latestAnalysis || !consentChecked}
              onClick={() => handleRequestLlm(false)}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-[var(--accent-fg)] transition hover:opacity-90 disabled:opacity-50"
            >
              <Sparkle size={14} aria-hidden="true" />
              <span>{busy ? "Getting guidance..." : "Get guidance"}</span>
            </button>
            {activeFeedback ? (
              <button
                type="button"
                disabled={busy || !consentChecked}
                onClick={() => handleRequestLlm(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
              >
                Regenerate
              </button>
            ) : null}
          </div>
        </div>
      )}

      {conflictMismatch ? (
        <div
          role="alert"
          className="rounded-[var(--radius-md)] border border-[var(--warn-border)] bg-[var(--warn-soft)] p-[var(--space-3)] text-[length:var(--text-xs)] text-[var(--warn)]"
        >
          <p className="font-semibold">Code changed since last local analysis (409)</p>
          <p className="mt-1">
            Click &ldquo;Run code analysis&rdquo; first so your latest code snapshot matches before
            requesting AI review.
          </p>
        </div>
      ) : null}

      {error && !conflictMismatch ? (
        <p role="alert" className="text-xs font-medium text-[var(--danger)]">
          {error}
        </p>
      ) : null}

      {notice ? (
        <p role="status" className="text-xs font-medium text-[var(--ok)]">
          {notice}
        </p>
      ) : null}

      {activeFeedback && activeFeedback.feedback ? (
        <article className="space-y-4 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
            <span className="inline-flex items-center gap-1 font-medium text-[var(--accent)]">
              <CheckCircle size={14} weight="bold" aria-hidden="true" />
              <span>Mentor guidance</span>
            </span>
            <span className="rounded bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
              Advisory only
            </span>
          </div>

          <p className="text-sm leading-relaxed text-[var(--text)]">
            {activeFeedback.feedback.summary}
          </p>

          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
              <dt className="font-medium text-[var(--text)]">Time complexity note</dt>
              <dd className="mt-1 text-[var(--text-muted)]">
                {activeFeedback.feedback.time_complexity_note}
              </dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
              <dt className="font-medium text-[var(--text)]">Space complexity note</dt>
              <dd className="mt-1 text-[var(--text-muted)]">
                {activeFeedback.feedback.space_complexity_note}
              </dd>
            </div>
          </dl>

          {activeFeedback.feedback.issues.length > 0 ? (
            <div className="space-y-2">
              <h4 className="font-semibold text-[var(--text)]">Qualitative code notes</h4>
              <ul className="space-y-2">
                {activeFeedback.feedback.issues.map((issue, idx) => (
                  <li
                    key={`${issue.title}-${idx}`}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--text)]">{issue.title}</span>
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        {issue.category}
                        {issue.line_start ? ` L${issue.line_start}` : ""}
                        {issue.line_end && issue.line_end !== issue.line_start
                          ? `-${issue.line_end}`
                          : ""}
                      </span>
                    </div>
                    <p className="mt-1 text-[var(--text-muted)]">{issue.explanation}</p>
                    <p className="mt-1 text-[var(--accent)]">Suggestion: {issue.suggestion}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {activeFeedback.feedback.edge_cases.length > 0 ? (
            <div>
              <h4 className="font-semibold text-[var(--text)]">Edge cases to double check</h4>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-[var(--text-muted)]">
                {activeFeedback.feedback.edge_cases.map((edge, idx) => (
                  <li key={idx}>{edge}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
            <p className="font-medium text-[var(--text)]">
              Next study focus: {activeFeedback.feedback.study_next}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <WarningCircle size={13} aria-hidden="true" />
              <span>{activeFeedback.feedback.advisory_note}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
            {(
              [
                { value: "useful", label: "Useful", icon: ThumbsUp },
                { value: "incorrect", label: "Incorrect", icon: ThumbsDown },
                { value: "not_applicable", label: "Not applicable", icon: Prohibit },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const fbKey = `llm_feedback:${activeFeedback.id}:`;
              const active = feedbackMap[fbKey]?.label === opt.value;
              const isBusy = busyFeedbackKey === fbKey;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={isBusy}
                  aria-pressed={active}
                  onClick={() => onFeedback("llm_feedback", activeFeedback.id, "", opt.value)}
                  className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  <Icon size={13} weight={active ? "fill" : "regular"} aria-hidden="true" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </article>
      ) : null}
    </section>
  );
}
