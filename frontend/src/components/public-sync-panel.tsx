"use client";

import { ArrowsClockwise, Info } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { SyncStateItem } from "@/types/api";

interface SyncApiResult {
  provider: string;
  status: string;
  cursor?: string | null;
  imported_count: number;
  duplicate_count: number;
  message: string;
}

function deriveHandleFromCursor(cursor?: string | null): string {
  if (!cursor || cursor.startsWith("cursor-")) return "";
  const idx = cursor.indexOf(":");
  return idx > 0 ? cursor.slice(0, idx) : "";
}

export function PublicSyncPanel({
  accessToken,
  initialState,
}: {
  accessToken: string;
  initialState?: SyncStateItem | null;
}) {
  const router = useRouter();
  const headingId = useId();
  const scopeHintId = useId();
  const [username, setUsername] = useState(deriveHandleFromCursor(initialState?.cursor));
  const [cursor, setCursor] = useState(initialState?.cursor ?? "");
  const [payloadText, setPayloadText] = useState("[]");
  const [syncState, setSyncState] = useState<SyncStateItem | null>(initialState ?? null);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSync(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      const parsed = JSON.parse(payloadText);
      if (!Array.isArray(parsed)) {
        throw new Error("Optional public metadata batch must be a JSON array.");
      }
      const trimmedUser = username.trim();
      if (!trimmedUser && parsed.length === 0 && !cursor.trim()) {
        throw new Error("Enter a public LeetCode username or provide a JSON submission batch.");
      }

      const res = await apiFetch<SyncApiResult>(
        "/api/v1/sync/leetcode_public",
        accessToken,
        {
          method: "POST",
          body: JSON.stringify({
            username: trimmedUser || null,
            cursor: cursor.trim() || null,
            items: parsed,
          }),
        },
      );
      setSyncState({
        provider: res.provider,
        cursor: res.cursor ?? null,
        status: res.status,
        last_error: null,
        last_synced_at: new Date().toISOString(),
      });
      if (res.cursor) {
        setCursor(res.cursor);
      }
      setStatusMessage(
        `${res.message} (imported ${res.imported_count}, duplicates skipped ${res.duplicate_count})`,
      );
      router.refresh();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Public metadata sync failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={headingId} className="text-base font-semibold">
            LeetCode public profile sync (GraphQL)
          </h2>
          <p id={scopeHintId} className="mt-1 flex items-start gap-1.5 text-xs text-[var(--text-muted)]">
            <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              Fetches up to 20 recent public submissions via LeetCode GraphQL without cookies or
              passwords. Source code is never fetched; paste C++ code on any synced attempt to run
              AST analysis.
            </span>
          </p>
        </div>
        {syncState ? (
          <span className="rounded-md border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 font-mono text-xs text-[var(--text-muted)]">
            {syncState.status}
          </span>
        ) : null}
      </div>

      {syncState ? (
        <dl className="grid grid-cols-1 gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-[var(--text-muted)]">Last checkpoint</dt>
            <dd className="truncate font-mono text-[var(--text)]">{syncState.cursor ?? "None"}</dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Last synced</dt>
            <dd className="font-mono tabular-nums text-[var(--text)]">
              {syncState.last_synced_at
                ? new Date(syncState.last_synced_at).toLocaleString()
                : "Not synced yet"}
            </dd>
          </div>
          {syncState.last_error ? (
            <div className="sm:col-span-2">
              <dt className="text-[var(--danger)]">Last error</dt>
              <dd className="font-mono text-[var(--danger)]">{syncState.last_error}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      <form onSubmit={handleSync} aria-labelledby={headingId} className="space-y-3">
        <div>
          <label htmlFor="leetcode-username-input" className="mb-1 block text-xs font-medium">
            Public LeetCode username
          </label>
          <input
            id="leetcode-username-input"
            name="username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            aria-describedby={scopeHintId}
            placeholder="e.g. your_leetcode_handle"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            pattern="[A-Za-z0-9_-]{1,64}"
            className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2 font-mono text-xs text-[var(--text)]"
          />
        </div>

        <details className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/50 p-3">
          <summary className="cursor-pointer text-xs font-medium text-[var(--text-muted)]">
            Advanced: manual cursor or JSON batch override
          </summary>
          <div className="mt-3 space-y-3">
            <div>
              <label htmlFor="sync-cursor-input" className="mb-1 block text-xs font-medium">
                Sync cursor
              </label>
              <input
                id="sync-cursor-input"
                name="cursor"
                type="text"
                value={cursor}
                onChange={(e) => setCursor(e.target.value)}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="min-h-[38px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-xs text-[var(--text)]"
              />
            </div>

            <div>
              <label htmlFor="sync-items-input" className="mb-1 block text-xs font-medium">
                Manual public submission batch (JSON array)
              </label>
              <textarea
                id="sync-items-input"
                name="items"
                rows={3}
                value={payloadText}
                onChange={(e) => setPayloadText(e.target.value)}
                spellCheck={false}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 font-mono text-xs text-[var(--text)]"
              />
            </div>
          </div>
        </details>

        <button
          type="submit"
          disabled={busy}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-2 text-xs font-medium text-[var(--text)] transition hover:bg-[var(--border)]/40 disabled:opacity-50"
        >
          <ArrowsClockwise size={15} weight="bold" aria-hidden="true" />
          <span>{busy ? "Syncing..." : "Sync LeetCode submissions"}</span>
        </button>

        {statusMessage ? (
          <p role="status" aria-live="polite" className="text-xs font-medium text-[var(--ok)]">
            {statusMessage}
          </p>
        ) : null}
        {errorMessage ? (
          <p role="alert" className="text-xs font-medium text-[var(--danger)]">
            {errorMessage}
          </p>
        ) : null}
      </form>
    </section>
  );
}
