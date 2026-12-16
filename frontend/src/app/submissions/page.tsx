import { ArrowRight, Code, UploadSimple, UserCircle } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FormattedTimestamp } from "@/components/formatted-timestamp";
import { OutcomeBadge } from "@/components/status-badge";
import { AppShell } from "@/components/ui/app-shell";
import { EmptyState, MetricStrip, PageHeader } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { SubmissionResponse, SyncStateItem } from "@/types/api";

function deriveHandleFromCursor(cursor?: string | null): string | null {
  if (!cursor || cursor.startsWith("cursor-")) return null;
  const idx = cursor.indexOf(":");
  return idx > 0 ? cursor.slice(0, idx) : null;
}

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
  let syncStates: SyncStateItem[] = [];
  let total = 0;
  let error: string | null = null;

  try {
    const [subRes, syncRes] = await Promise.all([
      apiFetch<{ items: SubmissionResponse[]; total: number }>(
        "/api/v1/submissions?limit=50",
        session.access_token,
        { cache: "no-store" },
      ),
      apiFetch<{ items: SyncStateItem[] }>("/api/v1/sync", session.access_token, {
        cache: "no-store",
      }),
    ]);
    submissions = subRes.items;
    total = subRes.total;
    syncStates = syncRes.items;
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load submissions.";
  }

  const leetcodeSync = syncStates.find((item) => item.provider === "leetcode_public") ?? null;
  const linkedHandle = deriveHandleFromCursor(leetcodeSync?.cursor);
  const analysedCount = submissions.filter((s) => s.ingestion_status === "analysed").length;
  const acceptedCount = submissions.filter((s) => s.outcome === "Accepted").length;

  return (
    <AppShell userEmail={session.user.email}>
      <main className="mx-auto max-w-[var(--content-max-w)] space-y-6 px-4 py-6 sm:px-6">
        <PageHeader
          title="Submissions"
          meta={`${total} recorded`}
          actions={
            <Link
              href="/settings#leetcode-sync"
              className="inline-flex min-h-[var(--control-sm)] items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-[length:var(--text-sm)] font-medium text-[var(--text)] transition hover:bg-[var(--surface-muted)]"
            >
              <UserCircle size={18} className="text-[var(--accent)]" aria-hidden="true" />
              <span>{linkedHandle ? `LeetCode: ${linkedHandle}` : "Connect LeetCode ID"}</span>
            </Link>
          }
        />

        <MetricStrip
          items={[
            { label: "Recorded attempts", value: total, tone: "default" },
            { label: "Accepted verdicts", value: acceptedCount, tone: "ok" },
            { label: "AST analysed", value: analysedCount, tone: "accent" },
            {
              label: "Linked profile",
              value: linkedHandle ?? "Not linked",
              tone: linkedHandle ? "default" : "warn",
            },
          ]}
        />

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
              Attempt history
            </h2>
            {leetcodeSync?.last_synced_at ? (
              <span className="text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
                Synced <FormattedTimestamp iso={leetcodeSync.last_synced_at} mode="datetime" />
              </span>
            ) : null}
          </div>

          {error ? (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
            >
              {error}
            </div>
          ) : null}

          {submissions.length === 0 && !error ? (
            <EmptyState
              icon={<UploadSimple size={28} aria-hidden="true" />}
              title="No submissions recorded yet"
              action={
                <Link
                  href="/settings#leetcode-sync"
                  className="inline-flex min-h-[var(--control-md)] items-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-[length:var(--text-sm)] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                >
                  <UserCircle size={18} aria-hidden="true" />
                  <span>Link LeetCode ID in Settings</span>
                </Link>
              }
            />
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="submissions-caption"
              className="table-wrapper rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]"
            >
              <table className="w-full border-collapse text-left text-[length:var(--text-sm)]">
                <caption id="submissions-caption" className="visually-hidden">
                  Recorded coding attempts
                </caption>
                <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)] text-[length:var(--text-xs)] uppercase tracking-wide text-[var(--text-muted)]">
                  <tr>
                    <th scope="col" className="px-4 py-3.5 font-medium">
                      Outcome
                    </th>
                    <th scope="col" className="px-4 py-3.5 font-medium">
                      Language
                    </th>
                    <th scope="col" className="px-4 py-3.5 font-medium">
                      Analysis state
                    </th>
                    <th scope="col" className="px-4 py-3.5 font-medium text-right">
                      Submitted
                    </th>
                    <th scope="col" className="px-4 py-3.5 font-medium text-right">
                      Inspect
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {submissions.map((sub) => (
                    <tr key={sub.id} className="transition hover:bg-[var(--surface-muted)]">
                      <td className="px-4 py-3.5">
                        <OutcomeBadge outcome={sub.outcome} />
                      </td>
                      <td className="px-4 py-3.5 font-medium text-[var(--text)]">
                        {sub.language}
                      </td>
                      <td className="px-4 py-3.5 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                        {sub.ingestion_status === "analysed" ? "Analysed" : "Pending code review"}
                      </td>
                      <td className="px-4 py-3.5 text-right text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
                        <FormattedTimestamp iso={sub.submitted_at} mode="datetime" />
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <Link
                          href={`/submissions/${sub.id}`}
                          className="inline-flex items-center gap-1.5 font-medium text-[var(--accent)] hover:underline"
                        >
                          <Code size={16} aria-hidden="true" />
                          <span>
                            {sub.ingestion_status === "analysed" ? "View analysis" : "Analyse"}
                          </span>
                          <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </AppShell>
  );
}
