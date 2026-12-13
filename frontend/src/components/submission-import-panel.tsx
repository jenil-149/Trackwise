"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch } from "@/lib/api";

const SAMPLE_JSON = JSON.stringify(
  [
    {
      problem_slug: "two-sum",
      external_submission_id: "sample-1001",
      language: "cpp",
      outcome: "Wrong Answer",
      submitted_at: "2026-12-12T10:00:00Z",
    },
    {
      problem_slug: "two-sum",
      external_submission_id: "sample-1002",
      language: "cpp",
      outcome: "Accepted",
      submitted_at: "2026-12-12T10:15:00Z",
    },
  ],
  null,
  2,
);

export function SubmissionImportPanel({ accessToken }: { accessToken: string }) {
  const router = useRouter();
  const [rawJson, setRawJson] = useState(SAMPLE_JSON);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleJsonImport(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);

    try {
      const parsed = JSON.parse(rawJson);
      const items = Array.isArray(parsed) ? parsed : parsed.items;
      if (!Array.isArray(items) || items.length === 0) {
        throw new Error("Provide a non-empty JSON array of submission records.");
      }

      const res = await apiFetch<{
        imported_count: number;
        duplicate_count: number;
        failed_count: number;
      }>("/api/v1/submissions/import-json", accessToken, {
        method: "POST",
        body: JSON.stringify({ provider: "json_import", items }),
      });
      setResult(
        `Imported ${res.imported_count}, skipped ${res.duplicate_count} duplicate(s), failed ${res.failed_count}.`,
      );
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="import-heading"
      className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
    >
      <div className="space-y-1">
        <h2 id="import-heading" className="text-base font-semibold text-[var(--text)]">
          JSON submission import &amp; sync scope
        </h2>
        <p className="text-xs leading-relaxed text-[var(--text-muted)]">
          Imports are idempotent by external submission ID. Missing fields are flagged as
          unavailable rather than guessed. LeetCode session-cookie scraping is disabled pending
          platform terms review; import accepted or unsuccessful history via JSON or manual entry.
        </p>
      </div>

      <form onSubmit={handleJsonImport} className="space-y-3">
        <label htmlFor="json-import-input" className="block text-sm font-medium text-[var(--text)]">
          Submission records JSON
        </label>
        <textarea
          id="json-import-input"
          rows={8}
          value={rawJson}
          onChange={(e) => setRawJson(e.target.value)}
          spellCheck={false}
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 font-mono text-xs text-[var(--text)]"
        />

        {error ? (
          <p role="alert" className="text-sm font-medium text-[var(--danger)]">
            {error}
          </p>
        ) : null}
        {result ? (
          <p role="status" className="text-sm font-medium text-[var(--ok)]">
            {result}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={busy}
          className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-fg)] transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
        >
          {busy ? "Importing..." : "Import JSON batch"}
        </button>
      </form>
    </section>
  );
}
