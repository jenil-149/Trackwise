import { redirect } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { OutcomeBadge } from "@/components/status-badge";
import { SubmissionImportPanel } from "@/components/submission-import-panel";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { SubmissionResponse } from "@/types/api";

export default async function SubmissionsPage() {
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

  let submissions: SubmissionResponse[] = [];
  let total = 0;
  let error: string | null = null;

  try {
    const res = await apiFetch<{ items: SubmissionResponse[]; total: number }>(
      "/api/v1/submissions?limit=50",
      session.access_token,
      { cache: "no-store" },
    );
    submissions = res.items;
    total = res.total;
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load submissions.";
  }

  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)]">
      <AppNav userEmail={session.user.email} />

      <main className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Submissions &amp; import</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Import structured attempt records via JSON or manual logging. Original source code is
            never retained.
          </p>
        </div>

        <SubmissionImportPanel accessToken={session.access_token} />

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Recorded attempt history</h2>
            <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
              {total} total
            </span>
          </div>

          {error ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-[var(--danger)]"
            >
              {error}
            </div>
          ) : null}

          {submissions.length === 0 && !error ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
              <p className="text-sm font-medium">No submissions recorded yet</p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Import a JSON batch above or log an attempt from any problem page.
              </p>
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="submissions-caption"
              className="table-wrapper rounded-xl border border-[var(--border)] bg-[var(--surface)]"
            >
              <table className="w-full border-collapse text-left text-sm">
                <caption id="submissions-caption" className="visually-hidden">
                  Recorded coding attempts
                </caption>
                <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)] text-xs uppercase tracking-wide text-[var(--text-muted)]">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Outcome
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Language
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Provider
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Ingestion
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium text-right">
                      Submitted
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {submissions.map((sub) => (
                    <tr key={sub.id}>
                      <td className="px-4 py-3">
                        <OutcomeBadge outcome={sub.outcome} />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">{sub.language}</td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--text-muted)]">
                        {sub.provider}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--text-muted)]">
                        {sub.ingestion_status}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[var(--text-muted)]">
                        {new Date(sub.submitted_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
