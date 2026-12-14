import { ArrowLeft, ArrowRight, ArrowSquareOut, MagnifyingGlass } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { ProblemStatusBadge } from "@/components/status-badge";
import { apiFetch } from "@/lib/api";
import {
  buildCatalogueHref,
  buildProblemsApiQuery,
  parseCatalogueSearchParams,
} from "@/lib/catalogue";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { ConceptSummary, ProblemSummary } from "@/types/api";

interface ProblemListResult {
  items: ProblemSummary[];
  total: number;
  limit: number;
  offset: number;
}

export default async function ProblemsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; difficulty?: string; concept?: string; page?: string }>;
}) {
  if (!getSupabasePublicConfig()) {
    redirect("/login?setup=missing_env");
  }
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) {
    redirect("/login");
  }

  const rawParams = await searchParams;
  const state = parseCatalogueSearchParams(rawParams);
  const { q, difficulty, concept, page, limit, offset } = state;

  let data: ProblemListResult = { items: [], total: 0, limit, offset };
  let concepts: ConceptSummary[] = [];
  let fetchError: string | null = null;

  try {
    const [problemsRes, conceptsRes] = await Promise.all([
      apiFetch<ProblemListResult>(
        `/api/v1/problems?${buildProblemsApiQuery(state)}`,
        session.access_token,
        { cache: "no-store" },
      ),
      apiFetch<{ items: ConceptSummary[] }>("/api/v1/concepts", session.access_token, {
        cache: "no-store",
      }),
    ]);
    data = problemsRes;
    concepts = conceptsRes.items;
  } catch (err) {
    fetchError =
      err instanceof Error
        ? err.message
        : "Unable to load problem catalogue from the backend API.";
  }

  const totalPages = Math.max(1, Math.ceil(data.total / limit));

  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)]">
      <AppNav userEmail={session.user.email} />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Problem catalogue</h1>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              Problem status is tracked separately from concept mastery.
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
            {data.total} problem{data.total === 1 ? "" : "s"}
          </span>
        </div>

        <search>
          <form
            method="GET"
            action="/problems"
            className="grid grid-cols-1 gap-3 sm:grid-cols-12"
          >
            <div className="sm:col-span-5">
              <label htmlFor="problem-search" className="visually-hidden">
                Search problems by title or slug
              </label>
              <div className="relative">
                <MagnifyingGlass
                  size={16}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                />
                <input
                  id="problem-search"
                  name="q"
                  type="search"
                  defaultValue={q}
                  placeholder="Search title or slug..."
                  className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] pl-9 pr-3 text-sm text-[var(--text)]"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="difficulty-filter" className="visually-hidden">
                Filter by difficulty
              </label>
              <select
                id="difficulty-filter"
                name="difficulty"
                defaultValue={difficulty}
                className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
              >
                <option value="">All difficulties</option>
                <option value="Easy">Easy</option>
                <option value="Medium">Medium</option>
                <option value="Hard">Hard</option>
              </select>
            </div>

            <div className="sm:col-span-3">
              <label htmlFor="concept-filter" className="visually-hidden">
                Filter by concept
              </label>
              <select
                id="concept-filter"
                name="concept"
                defaultValue={concept}
                className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
              >
                <option value="">All concepts</option>
                {concepts.map((item) => (
                  <option key={item.id} value={item.key}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-fg)] transition hover:opacity-90 active:scale-[0.98]"
              >
                Filter
              </button>
            </div>
          </form>
        </search>

        {fetchError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-[var(--danger)]"
          >
            <p className="font-medium">Backend connection needed</p>
            <p className="mt-1 text-xs">{fetchError}</p>
          </div>
        ) : null}

        {data.items.length === 0 && !fetchError ? (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
            <p className="text-sm font-medium text-[var(--text)]">No matching problems found</p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Clear filters or import submissions from the Submissions &amp; Import page.
            </p>
          </div>
        ) : null}

        {data.items.length > 0 ? (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="catalogue-caption"
            className="table-wrapper rounded-xl border border-[var(--border)] bg-[var(--surface)]"
          >
            <table className="w-full border-collapse text-left text-sm">
              <caption id="catalogue-caption" className="visually-hidden">
                Available DSA problems and your current status
              </caption>
              <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)] text-xs uppercase tracking-wide text-[var(--text-muted)]">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Problem
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Concepts
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Difficulty
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {data.items.map((problem) => (
                  <tr key={problem.id} className="hover:bg-[var(--surface-muted)]/60">
                    <th scope="row" className="px-4 py-3 font-medium text-[var(--text)]">
                      <Link
                        href={`/problems/${problem.id}`}
                        className="underline-offset-4 hover:underline"
                      >
                        {problem.title}
                      </Link>
                    </th>
                    <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                      {problem.concepts.length > 0
                        ? problem.concepts.map((c) => c.name).join(", ")
                        : "Untagged"}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[var(--text-muted)]">
                      {problem.difficulty}
                    </td>
                    <td className="px-4 py-3">
                      <ProblemStatusBadge status={problem.user_status} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-3">
                        <Link
                          href={`/problems/${problem.id}`}
                          className="text-xs font-medium text-[var(--accent)] hover:underline"
                        >
                          Practice &amp; reflect
                        </Link>
                        {problem.external_url ? (
                          <a
                            href={problem.external_url}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open ${problem.title} on external platform`}
                            className="text-[var(--text-muted)] hover:text-[var(--text)]"
                          >
                            <ArrowSquareOut size={15} />
                          </a>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {data.total > limit ? (
          <nav
            aria-label="Catalogue pagination"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-xs"
          >
            <span className="font-mono tabular-nums text-[var(--text-muted)]">
              Showing {offset + 1} to {Math.min(offset + data.items.length, data.total)} of{" "}
              {data.total} (page {page} of {totalPages})
            </span>
            <div className="flex items-center gap-2">
              {page > 1 ? (
                <Link
                  href={buildCatalogueHref({ q, difficulty, concept }, page - 1)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 font-medium text-[var(--text)] transition hover:bg-[var(--surface-muted)]"
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Previous</span>
                </Link>
              ) : (
                <span
                  aria-disabled="true"
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-[var(--text-muted)] opacity-50"
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Previous</span>
                </span>
              )}

              {page < totalPages ? (
                <Link
                  href={buildCatalogueHref({ q, difficulty, concept }, page + 1)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 font-medium text-[var(--text)] transition hover:bg-[var(--surface-muted)]"
                >
                  <span>Next</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              ) : (
                <span
                  aria-disabled="true"
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-[var(--text-muted)] opacity-50"
                >
                  <span>Next</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </span>
              )}
            </div>
          </nav>
        ) : null}
      </main>
    </div>
  );
}
