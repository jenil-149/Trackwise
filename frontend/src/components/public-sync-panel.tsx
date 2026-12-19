"use client";

import { ArrowsClockwise, UserCircle } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { FormattedTimestamp } from "@/components/formatted-timestamp";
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
      const trimmedUser = username.trim();
      if (!trimmedUser) {
        throw new Error("Enter your public LeetCode ID to sync recent submissions.");
      }

      const res = await apiFetch<SyncApiResult>("/api/v1/sync/leetcode_public", accessToken, {
        method: "POST",
        body: JSON.stringify({
          username: trimmedUser,
          limit: 50,
          cursor: syncState?.cursor ?? null,
          items: [],
        }),
      });
      setSyncState({
        provider: res.provider,
        cursor: res.cursor ?? null,
        status: res.status,
        last_error: null,
        last_synced_at: new Date().toISOString(),
      });
      setStatusMessage(
        `${res.message} (imported ${res.imported_count}, duplicates skipped ${res.duplicate_count})`,
      );
      router.refresh();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "LeetCode profile sync failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="leetcode-sync"
      aria-labelledby={headingId}
      className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-[var(--space-6)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h2
            id={headingId}
            className="flex items-center gap-2 text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
          >
            <UserCircle size={22} className="text-[var(--accent)]" aria-hidden="true" />
            <span>LeetCode ID &amp; activity sync</span>
          </h2>
          <p id={scopeHintId} className="text-[length:var(--text-sm)] text-[var(--text-muted)]">
            Connect your public LeetCode ID to import recent public submissions and accepted
            solves, or use Sync 30d inside the Trackwise extension for 30-day history. Source code
            is never fetched.
          </p>
        </div>
        {syncState ? (
          <span className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-muted)]">
            {syncState.status}
          </span>
        ) : null}
      </div>

      {syncState ? (
        <dl className="grid grid-cols-1 gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-muted)] p-[var(--space-3)] text-[length:var(--text-xs)] sm:grid-cols-2">
          <div>
            <dt className="text-[var(--text-muted)]">Connected handle</dt>
            <dd className="truncate font-medium text-[var(--text)]">
              {deriveHandleFromCursor(syncState.cursor) || "Not linked"}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Last synced</dt>
            <dd className="tabular-nums text-[var(--text)]">
              {syncState.last_synced_at ? (
                <FormattedTimestamp iso={syncState.last_synced_at} mode="datetime" />
              ) : (
                "Not synced yet"
              )}
            </dd>
          </div>
          {syncState.last_error ? (
            <div className="sm:col-span-2">
              <dt className="text-[var(--danger)]">Last error</dt>
              <dd className="text-[var(--danger)]">{syncState.last_error}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      <form onSubmit={handleSync} aria-labelledby={headingId} className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1 space-y-1.5">
            <label
              htmlFor="leetcode-username-input"
              className="block text-[length:var(--text-sm)] font-medium text-[var(--text)]"
            >
              Public LeetCode ID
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
              className="block h-[42px] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg)] px-[var(--space-3)] text-[length:var(--text-sm)] text-[var(--text)]"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-[42px] shrink-0 items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-[var(--space-4)] text-[length:var(--text-sm)] font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <ArrowsClockwise size={18} weight="bold" aria-hidden="true" />
            <span>{busy ? "Syncing..." : "Sync LeetCode submissions"}</span>
          </button>
        </div>

        {statusMessage ? (
          <p role="status" aria-live="polite" className="text-[length:var(--text-sm)] font-medium text-[var(--ok)]">
            {statusMessage}
          </p>
        ) : null}
        {errorMessage ? (
          <p role="alert" className="text-[length:var(--text-sm)] font-medium text-[var(--danger)]">
            {errorMessage}
          </p>
        ) : null}
      </form>
    </section>
  );
}
