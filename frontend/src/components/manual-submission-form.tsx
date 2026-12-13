"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api";
import type { PreferredLanguage, SubmissionOutcome, SubmissionResponse } from "@/types/api";

const OUTCOMES: SubmissionOutcome[] = [
  "Accepted",
  "Wrong Answer",
  "Time Limit Exceeded",
  "Runtime Error",
  "Compilation Error",
  "Unknown",
];

const LANGUAGES: PreferredLanguage[] = ["cpp", "python", "typescript", "java", "other"];

export function ManualSubmissionForm({
  problemId,
  accessToken,
  defaultLanguage = "cpp",
  onLogged,
}: {
  problemId: string;
  accessToken: string;
  defaultLanguage?: string;
  onLogged?: (sub: SubmissionResponse) => void;
}) {
  const [language, setLanguage] = useState(defaultLanguage);
  const [outcome, setOutcome] = useState<SubmissionOutcome>("Accepted");
  const [externalId, setExternalId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setStatusMessage(null);

    try {
      const created = await apiFetch<SubmissionResponse>("/api/v1/submissions", accessToken, {
        method: "POST",
        body: JSON.stringify({
          problem_id: problemId,
          provider: "manual",
          external_submission_id: externalId.trim() || null,
          language,
          outcome,
          submitted_at: new Date().toISOString(),
        }),
      });
      setExternalId("");
      setStatusMessage(
        created.deduplicated
          ? "Submission ID already recorded; duplicate skipped."
          : "Attempt logged. Raw source code is never stored.",
      );
      onLogged?.(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to record submission.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" aria-labelledby="log-attempt-heading">
      <div>
        <h2 id="log-attempt-heading" className="text-base font-semibold text-[var(--text)]">
          Log coding attempt
        </h2>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Trackwise stores submission metadata and outcomes only. Original source code is never
          persisted.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <label htmlFor="sub-language" className="block text-sm font-medium text-[var(--text)]">
            Language
          </label>
          <select
            id="sub-language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
          >
            {LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="sub-outcome" className="block text-sm font-medium text-[var(--text)]">
            Outcome
          </label>
          <select
            id="sub-outcome"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value as SubmissionOutcome)}
            className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
          >
            {OUTCOMES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="sub-ext-id" className="block text-sm font-medium text-[var(--text)]">
            External ID (optional)
          </label>
          <input
            id="sub-ext-id"
            type="text"
            value={externalId}
            onChange={(e) => setExternalId(e.target.value)}
            placeholder="e.g. lc-1482910"
            className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--text)]"
          />
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      {statusMessage ? (
        <p role="status" className="text-sm font-medium text-[var(--ok)]">
          {statusMessage}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-fg)] transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
      >
        {submitting ? "Logging..." : "Log attempt"}
      </button>
    </form>
  );
}
