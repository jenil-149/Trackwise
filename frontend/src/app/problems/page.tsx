import { ArrowSquareOut, MagnifyingGlass } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { ProblemStatusBadge } from "@/components/status-badge";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { ProblemSummary } from "@/types/api";

interface ProblemListResult {
  items: ProblemSummary[];
  total: number;
}

export default async function ProblemsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; difficulty?: string }>;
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

  const params = await searchParams;
  const q = params.q?.trim() ?? "";
  const difficulty = params.difficulty?.trim() ?? "";

  const query = new URLSearchParams();
  if (q) query.set("q", q);
  if (difficulty) query.set("difficulty", difficulty);

  let data: ProblemListResult = { items: [], total: 0 };
  let fetchError: string | null = null;

  try {
    data = await apiFetch<ProblemListResult>(
      `/api/v1/problems?${query.toString()}`,
      session.access_token,
      { cache: "no-store" },
    );
  } catch (err) {
    fetchError =
      err instanceof Error
        ? err.message
        : "Unable to load problem catalogue from the backend API.";
  }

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
            <div className="sm:col-span-7">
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

            <div className="sm:col-span-3">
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
      </main>
    </div>
  );
}
