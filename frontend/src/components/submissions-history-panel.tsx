"use client";

import {
  ArrowRight,
  ArrowsClockwise,
  ArrowSquareOut,
  Code,
  MagnifyingGlass,
  UserCircle,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { FormattedTimestamp } from "@/components/formatted-timestamp";
import { OutcomeBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type { ProblemSummary, SubmissionResponse, SyncStateItem } from "@/types/api";

function deriveHandleFromCursor(cursor?: string | null): string | null {
  if (!cursor || cursor.startsWith("cursor-")) return null;
  const idx = cursor.indexOf(":");
  return idx > 0 ? cursor.slice(0, idx) : null;
}

const SUPPORTED_ANALYSIS_LANGUAGES = new Set(["cpp", "c++", "cxx"]);

function getAnalysisState(sub: SubmissionResponse): {
  key: "analysed" | "pending" | "failed" | "unsupported";
  label: string;
  actionLabel: string;
  toneClass: string;
} {
  if (sub.ingestion_status === "analysed") {
    return {
      key: "analysed",
      label: "Analysed",
      actionLabel: "View analysis",
      toneClass: "text-[var(--ok)]",
    };
  }
  const metaStatus =
    typeof sub.metadata?.analysis_status === "string" ? sub.metadata.analysis_status : "";
  if (metaStatus === "failed") {
    return {
      key: "failed",
      label: "Analysis failed",
      actionLabel: "Retry analysis",
      toneClass: "text-[var(--danger)]",
    };
  }
  if (!SUPPORTED_ANALYSIS_LANGUAGES.has(sub.language.toLowerCase())) {
    return {
      key: "unsupported",
      label: "Unsupported language",
      actionLabel: "Inspect submission",
      toneClass: "text-[var(--text-muted)]",
    };
  }
  return {
    key: "pending",
    label: "Pending analysis",
    actionLabel: "Analyse submission",
    toneClass: "text-[var(--warn)]",
  };
}

export function SubmissionsHistoryPanel({
  accessToken,
  submissions,
  problems,
  syncState,
}: {
  accessToken: string;
  submissions: SubmissionResponse[];
  problems: ProblemSummary[];
  syncState: SyncStateItem | null;
}) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState("");
  const [verdictFilter, setVerdictFilter] = useState("");
  const [languageFilter, setLanguageFilter] = useState("");
  const [analysisFilter, setAnalysisFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");

  const [activeSyncState, setActiveSyncState] = useState<SyncStateItem | null>(syncState);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const problemById = useMemo(() => {
    const map = new Map<string, ProblemSummary>();
    for (const p of problems) map.set(p.id, p);
    return map;
  }, [problems]);

  const languages = useMemo(() => {
    const seen = new Set<string>();
    for (const s of submissions) {
      if (s.language) seen.add(s.language);
    }
    return Array.from(seen).sort();
  }, [submissions]);

  const linkedHandle = deriveHandleFromCursor(activeSyncState?.cursor);

  async function handleQuickSync() {
    if (!linkedHandle || syncBusy) return;
    setSyncBusy(true);
    setSyncNotice(null);
    setSyncError(null);
    try {
      const res = await apiFetch<{
        status: string;
        cursor?: string | null;
        imported_count: number;
        duplicate_count: number;
      }>("/api/v1/sync/leetcode_public", accessToken, {
        method: "POST",
        body: JSON.stringify({
          username: linkedHandle,
          limit: 50,
          cursor: activeSyncState?.cursor ?? null,
          items: [],
        }),
      });
      setActiveSyncState({
        provider: "leetcode_public",
        cursor: res.cursor ?? activeSyncState?.cursor ?? null,
        status: res.status ?? "succeeded",
        last_error: null,
        last_synced_at: new Date().toISOString(),
      });
      setSyncNotice(`Synced: ${res.imported_count} new, ${res.duplicate_count} already saved.`);
      router.refresh();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "Sync failed.");
    } finally {
      setSyncBusy(false);
    }
  }

  const filteredSubmissions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const nowMs = Date.now();
    const windowMs =
      dateFilter === "7d" ? 7 * 86_400_000 : dateFilter === "30d" ? 30 * 86_400_000 : 0;

    return [...submissions]
      .sort((a, b) => new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime())
      .filter((sub) => {
        const prob = problemById.get(sub.problem_id);
        if (q) {
          const title = (prob?.title ?? "").toLowerCase();
          const slug = (prob?.slug ?? "").toLowerCase();
          if (!title.includes(q) && !slug.includes(q)) return false;
        }
        if (verdictFilter && sub.outcome !== verdictFilter) return false;
        if (languageFilter && sub.language !== languageFilter) return false;
        if (analysisFilter && getAnalysisState(sub).key !== analysisFilter) return false;
        if (windowMs > 0 && nowMs - new Date(sub.submitted_at).getTime() > windowMs) return false;
        return true;
      });
  }, [
    submissions,
    problemById,
    searchQuery,
    verdictFilter,
    languageFilter,
    analysisFilter,
    dateFilter,
  ]);

  const hasFilters = Boolean(
    searchQuery || verdictFilter || languageFilter || analysisFilter || dateFilter,
  );

  return (
    <div className="space-y-6">
      <section
        aria-label="Linked LeetCode profile"
        className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-5 py-4"
      >
        <div className="flex flex-wrap items-center gap-3">
          <UserCircle size={24} className="text-[var(--accent)]" aria-hidden="true" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[length:var(--text-sm)] font-semibold text-[var(--text)]">
                {linkedHandle ? linkedHandle : "LeetCode profile not connected"}
              </span>
              {activeSyncState ? (
                <span className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
                  {activeSyncState.status}
                </span>
              ) : null}
            </div>
            <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
              {activeSyncState?.last_synced_at ? (
                <>
                  Last synced{" "}
                  <FormattedTimestamp iso={activeSyncState.last_synced_at} mode="datetime" />
                </>
              ) : (
                "Link your public LeetCode ID in Settings to import recent attempts."
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {linkedHandle ? (
            <>
              <a
                href={`https://leetcode.com/u/${encodeURIComponent(linkedHandle)}/`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[length:var(--text-xs)] font-medium text-[var(--text)] hover:bg-[var(--surface-muted)]"
              >
                <span>LeetCode profile</span>
                <ArrowSquareOut size={14} aria-hidden="true" />
              </a>
              <button
                type="button"
                disabled={syncBusy}
                onClick={handleQuickSync}
                className="inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-3.5 text-[length:var(--text-xs)] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <ArrowsClockwise size={14} aria-hidden="true" />
                <span>{syncBusy ? "Syncing..." : "Sync"}</span>
              </button>
            </>
          ) : (
            <Link
              href="/settings#leetcode-sync"
              className="inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-3.5 text-[length:var(--text-xs)] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
            >
              <span>Connect LeetCode ID</span>
            </Link>
          )}
        </div>
      </section>

      {syncNotice ? (
        <p role="status" className="text-[length:var(--text-xs)] font-medium text-[var(--ok)]">
          {syncNotice}
        </p>
      ) : null}
      {syncError ? (
        <p role="alert" className="text-[length:var(--text-xs)] font-medium text-[var(--danger)]">
          {syncError}
        </p>
      ) : null}

      <section aria-labelledby="submissions-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="submissions-heading"
            className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
          >
            Attempt history
          </h2>
          <span className="text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
            Showing {filteredSubmissions.length} of {submissions.length} loaded
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
          <div className="relative lg:col-span-4">
            <label htmlFor="sub-search" className="visually-hidden">
              Search submissions by problem
            </label>
            <MagnifyingGlass
              size={15}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
            />
            <input
              id="sub-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search problem title..."
              className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] pl-9 pr-3 text-[length:var(--text-sm)] text-[var(--text)]"
            />
          </div>

          <select
            aria-label="Filter by verdict"
            value={verdictFilter}
            onChange={(e) => setVerdictFilter(e.target.value)}
            className="min-h-[var(--control-md)] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[length:var(--text-sm)] text-[var(--text)] lg:col-span-2"
          >
            <option value="">All verdicts</option>
            <option value="Accepted">Accepted</option>
            <option value="Wrong Answer">Wrong Answer</option>
            <option value="Time Limit Exceeded">Time Limit Exceeded</option>
            <option value="Runtime Error">Runtime Error</option>
            <option value="Compilation Error">Compilation Error</option>
          </select>

          <select
            aria-label="Filter by language"
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            className="min-h-[var(--control-md)] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[length:var(--text-sm)] text-[var(--text)] lg:col-span-2"
          >
            <option value="">All languages</option>
            {languages.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by analysis state"
            value={analysisFilter}
            onChange={(e) => setAnalysisFilter(e.target.value)}
            className="min-h-[var(--control-md)] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[length:var(--text-sm)] text-[var(--text)] lg:col-span-2"
          >
            <option value="">All states</option>
            <option value="analysed">Analysed</option>
            <option value="pending">Pending analysis</option>
            <option value="failed">Analysis failed</option>
            <option value="unsupported">Unsupported language</option>
          </select>

          <select
            aria-label="Filter by date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="min-h-[var(--control-md)] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[length:var(--text-sm)] text-[var(--text)] lg:col-span-2"
          >
            <option value="">All dates</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </select>
        </div>

        {hasFilters ? (
          <div>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setVerdictFilter("");
                setLanguageFilter("");
                setAnalysisFilter("");
                setDateFilter("");
              }}
              className="text-[length:var(--text-xs)] font-medium text-[var(--accent)] hover:underline"
            >
              Clear filters
            </button>
          </div>
        ) : null}

        {filteredSubmissions.length === 0 ? (
          <EmptyState
            title={
              submissions.length === 0
                ? "No submissions recorded yet"
                : "No submissions match the selected filters"
            }
          />
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="submissions-caption"
            className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]"
          >
            <table className="w-full border-collapse text-left text-[length:var(--text-sm)]">
              <caption id="submissions-caption" className="visually-hidden">
                Recorded coding attempts sorted newest first
              </caption>
              <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)] text-[length:var(--text-xs)] uppercase tracking-wide text-[var(--text-muted)]">
                <tr>
                  <th scope="col" className="px-4 py-3.5 font-medium">
                    Problem
                  </th>
                  <th scope="col" className="px-4 py-3.5 font-medium">
                    Verdict
                  </th>
                  <th scope="col" className="px-4 py-3.5 font-medium">
                    Language
                  </th>
                  <th scope="col" className="px-4 py-3.5 font-medium">
                    Analysis status
                  </th>
                  <th scope="col" className="px-4 py-3.5 font-medium text-right">
                    Submitted
                  </th>
                  <th scope="col" className="px-4 py-3.5 font-medium text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filteredSubmissions.map((sub) => {
                  const problem = problemById.get(sub.problem_id);
                  const analysisState = getAnalysisState(sub);
                  return (
                    <tr key={sub.id} className="transition hover:bg-[var(--surface-muted)]/60">
                      <td className="px-4 py-3.5 font-medium text-[var(--text)]">
                        <Link
                          href={`/problems/${sub.problem_id}`}
                          className="hover:text-[var(--accent)] hover:underline"
                        >
                          {problem?.title ?? "Tracked problem"}
                        </Link>
                      </td>
                      <td className="px-4 py-3.5">
                        <OutcomeBadge outcome={sub.outcome} />
                      </td>
                      <td className="px-4 py-3.5 text-[var(--text-secondary)]">{sub.language}</td>
                      <td className={`px-4 py-3.5 text-[length:var(--text-xs)] font-medium ${analysisState.toneClass}`}>
                        {analysisState.label}
                      </td>
                      <td className="px-4 py-3.5 text-right text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
                        <FormattedTimestamp iso={sub.submitted_at} mode="datetime" />
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <Link
                          href={`/submissions/${sub.id}`}
                          className="inline-flex items-center gap-1.5 text-[length:var(--text-xs)] font-semibold text-[var(--accent)] hover:underline"
                        >
                          <Code size={15} aria-hidden="true" />
                          <span>{analysisState.actionLabel}</span>
                          <ArrowRight size={13} aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
