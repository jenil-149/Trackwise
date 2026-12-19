"use client";

import {
  ArrowLeft,
  ArrowRight,
  ArrowsDownUp,
  ArrowSquareOut,
  MagnifyingGlass,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ProblemStatusBadge } from "@/components/status-badge";
import { EmptyState, InfoHint } from "@/components/ui/primitives";
import { ALLOWED_PAGE_SIZES, buildCatalogueHref, type CatalogueQueryState } from "@/lib/catalogue";
import type { ConceptSummary, ProblemSummary } from "@/types/api";

type SortColumn = "title" | "difficulty" | "status";
type SortDir = "asc" | "desc";

const DIFFICULTY_RANK: Record<string, number> = { Easy: 1, Medium: 2, Hard: 3, Unknown: 4 };
const STATUS_RANK: Record<string, number> = { New: 1, Attempted: 2, Solved: 3, Mastered: 4 };

export function CatalogueWorkspace({
  problems,
  concepts,
  total,
  state,
}: {
  problems: ProblemSummary[];
  concepts: ConceptSummary[];
  total: number;
  state: CatalogueQueryState;
}) {
  const router = useRouter();
  const [searchInput, setSearchInput] = useState(state.q);
  const [sortCol, setSortCol] = useState<SortColumn>("title");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const isFirstRender = useRef(true);

  useEffect(() => {
    setSearchInput(state.q);
  }, [state.q]);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      if (searchInput.trim() !== state.q) {
        router.push(
          buildCatalogueHref(
            {
              q: searchInput.trim(),
              difficulty: state.difficulty,
              concept: state.concept,
              status: state.status,
              limit: state.limit,
            },
            1,
          ),
        );
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, state.q, state.difficulty, state.concept, state.status, state.limit, router]);

  function navigateWith(
    patch: Partial<Pick<CatalogueQueryState, "q" | "difficulty" | "concept" | "status" | "limit">>,
    targetPage = 1,
  ) {
    router.push(
      buildCatalogueHref(
        {
          q: patch.q ?? searchInput.trim(),
          difficulty: patch.difficulty ?? state.difficulty,
          concept: patch.concept ?? state.concept,
          status: patch.status ?? state.status,
          limit: patch.limit ?? state.limit,
        },
        targetPage,
      ),
    );
  }

  function toggleSort(col: SortColumn) {
    if (sortCol === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(col);
      setSortDir("asc");
    }
  }

  const sortedProblems = useMemo(() => {
    const mult = sortDir === "asc" ? 1 : -1;
    return [...problems].sort((a, b) => {
      if (sortCol === "difficulty") {
        return ((DIFFICULTY_RANK[a.difficulty] ?? 9) - (DIFFICULTY_RANK[b.difficulty] ?? 9)) * mult;
      }
      if (sortCol === "status") {
        return ((STATUS_RANK[a.user_status] ?? 9) - (STATUS_RANK[b.user_status] ?? 9)) * mult;
      }
      return a.title.localeCompare(b.title) * mult;
    });
  }, [problems, sortCol, sortDir]);

  const activeFilters = [
    state.q ? `Query: "${state.q}"` : null,
    state.difficulty ? `Difficulty: ${state.difficulty}` : null,
    state.concept
      ? `Concept: ${concepts.find((c) => c.key === state.concept)?.name ?? state.concept}`
      : null,
    state.status ? `Status: ${state.status}` : null,
  ].filter(Boolean) as string[];

  const totalPages = Math.max(1, Math.ceil(total / state.limit));
  const rangeStart = total === 0 ? 0 : state.offset + 1;
  const rangeEnd = Math.min(total, state.offset + problems.length);

  return (
    <div className="space-y-5">
      <search>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
          <div className="relative lg:col-span-5">
            <label htmlFor="problem-search" className="visually-hidden">
              Search problems by title or slug
            </label>
            <MagnifyingGlass
              size={16}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
            />
            <input
              id="problem-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search problem title or slug..."
              className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] pl-9 pr-3 text-[length:var(--text-sm)] text-[var(--text)]"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="difficulty-filter" className="visually-hidden">
              Filter by difficulty
            </label>
            <select
              id="difficulty-filter"
              value={state.difficulty}
              onChange={(e) => navigateWith({ difficulty: e.target.value })}
              className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[length:var(--text-sm)] text-[var(--text)]"
            >
              <option value="">All difficulties</option>
              <option value="Easy">Easy</option>
              <option value="Medium">Medium</option>
              <option value="Hard">Hard</option>
            </select>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="concept-filter" className="visually-hidden">
              Filter by concept
            </label>
            <select
              id="concept-filter"
              value={state.concept}
              onChange={(e) => navigateWith({ concept: e.target.value })}
              className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[length:var(--text-sm)] text-[var(--text)]"
            >
              <option value="">All concepts</option>
              {concepts.map((c) => (
                <option key={c.id} value={c.key}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="status-filter" className="visually-hidden">
              Filter by status
            </label>
            <select
              id="status-filter"
              value={state.status}
              onChange={(e) => navigateWith({ status: e.target.value })}
              className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[length:var(--text-sm)] text-[var(--text)]"
            >
              <option value="">All statuses</option>
              <option value="New">New</option>
              <option value="Attempted">Attempted</option>
              <option value="Solved">Solved</option>
              <option value="Mastered">Mastered</option>
            </select>
          </div>
        </div>
      </search>

      <div className="flex flex-wrap items-center justify-between gap-3 text-[length:var(--text-xs)]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="tabular-nums text-[var(--text-muted)]">
            Showing {rangeStart}–{rangeEnd} of {total}
          </span>
          {activeFilters.map((pill) => (
            <span
              key={pill}
              className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 text-[var(--text-secondary)]"
            >
              {pill}
            </span>
          ))}
          {activeFilters.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                router.push(buildCatalogueHref({ q: "", difficulty: "", concept: "", status: "", limit: state.limit }, 1));
              }}
              className="font-medium text-[var(--accent)] hover:underline"
            >
              Clear filters
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="page-size-select" className="text-[var(--text-muted)]">
            Rows
          </label>
          <select
            id="page-size-select"
            value={state.limit}
            onChange={(e) => navigateWith({ limit: Number(e.target.value) })}
            className="min-h-[32px] rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface)] px-2 text-[length:var(--text-xs)] text-[var(--text)]"
          >
            {ALLOWED_PAGE_SIZES.map((sz) => (
              <option key={sz} value={sz}>
                {sz}
              </option>
            ))}
          </select>
        </div>
      </div>

      {sortedProblems.length === 0 ? (
        <EmptyState
          title="No problems match your filters"
          action={
            activeFilters.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setSearchInput("");
                  router.push("/problems");
                }}
                className="text-[length:var(--text-xs)] font-semibold text-[var(--accent)] hover:underline"
              >
                Reset all filters
              </button>
            ) : undefined
          }
        />
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="catalogue-caption"
          className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]"
        >
          <table className="w-full border-collapse text-left text-[length:var(--text-sm)]">
            <caption id="catalogue-caption" className="visually-hidden">
              Tracked DSA problem catalogue
            </caption>
            <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)] text-[length:var(--text-xs)] uppercase tracking-wide text-[var(--text-muted)]">
              <tr>
                <th scope="col" className="px-4 py-3.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("title")}
                    className="inline-flex items-center gap-1 hover:text-[var(--text)]"
                  >
                    <span>Problem</span>
                    <ArrowsDownUp size={12} aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-4 py-3.5 font-medium">
                  Concepts
                </th>
                <th scope="col" className="px-4 py-3.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("difficulty")}
                    className="inline-flex items-center gap-1 hover:text-[var(--text)]"
                  >
                    <span>Difficulty</span>
                    <ArrowsDownUp size={12} aria-hidden="true" />
                  </button>
                </th>
                <th scope="col" className="px-4 py-3.5 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleSort("status")}
                      className="inline-flex items-center gap-1 hover:text-[var(--text)]"
                    >
                      <span>Status</span>
                      <ArrowsDownUp size={12} aria-hidden="true" />
                    </button>
                    <InfoHint
                      label="Status meanings"
                      text="New: no attempt. Attempted: attempted without Accepted. Solved: >= 1 Accepted (separate from Mastered)."
                    />
                  </span>
                </th>
                <th scope="col" className="px-4 py-3.5 font-medium text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {sortedProblems.map((p) => (
                <tr key={p.id} className="transition hover:bg-[var(--surface-muted)]/60">
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/problems/${p.id}`}
                      className="font-semibold text-[var(--text)] hover:text-[var(--accent)] hover:underline"
                    >
                      {p.title}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
                    {p.concepts.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {p.concepts.map((c) => (
                          <span
                            key={c.id}
                            className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5"
                          >
                            {c.name}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[var(--text-muted)]">Concept not assigned</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)]">
                    {p.difficulty === "Unknown" ? "Not classified" : p.difficulty}
                  </td>
                  <td className="px-4 py-2.5">
                    <ProblemStatusBadge status={p.user_status} />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center justify-end gap-2.5 text-[length:var(--text-xs)]">
                      {p.external_url ? (
                        <a
                          href={p.external_url}
                          target="_blank"
                          rel="noreferrer"
                          title={`Open ${p.title} on LeetCode`}
                          aria-label={`Open ${p.title} on LeetCode`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                        >
                          <ArrowSquareOut size={15} aria-hidden="true" />
                        </a>
                      ) : null}
                      <Link
                        href={`/problems/${p.id}`}
                        className="font-semibold text-[var(--accent)] hover:underline whitespace-nowrap"
                      >
                        Practice &amp; reflect
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 ? (
        <nav aria-label="Catalogue pagination" className="flex items-center justify-between pt-2">
          <Link
            href={buildCatalogueHref(state, Math.max(1, state.page - 1))}
            aria-disabled={state.page <= 1}
            className={`inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 text-[length:var(--text-xs)] font-medium ${
              state.page <= 1 ? "pointer-events-none opacity-40" : "hover:bg-[var(--surface-muted)]"
            }`}
          >
            <ArrowLeft size={13} aria-hidden="true" />
            <span>Previous</span>
          </Link>

          <span className="text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
            Page {state.page} of {totalPages}
          </span>

          <Link
            href={buildCatalogueHref(state, Math.min(totalPages, state.page + 1))}
            aria-disabled={state.page >= totalPages}
            className={`inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 text-[length:var(--text-xs)] font-medium ${
              state.page >= totalPages
                ? "pointer-events-none opacity-40"
                : "hover:bg-[var(--surface-muted)]"
            }`}
          >
            <span>Next</span>
            <ArrowRight size={13} aria-hidden="true" />
          </Link>
        </nav>
      ) : null}
    </div>
  );
}
