import { redirect } from "next/navigation";
import { SubmissionsHistoryPanel } from "@/components/submissions-history-panel";
import { AppShell } from "@/components/ui/app-shell";
import { MetricStrip, PageHeader } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { ProblemSummary, SubmissionResponse, SyncStateItem } from "@/types/api";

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
  let problems: ProblemSummary[] = [];
  let syncStates: SyncStateItem[] = [];
  let total = 0;
  let error: string | null = null;

  try {
    const [subRes, probRes, syncRes] = await Promise.all([
      apiFetch<{ items: SubmissionResponse[]; total: number }>(
        "/api/v1/submissions?limit=100",
        session.access_token,
        { cache: "no-store" },
      ),
      apiFetch<{ items: ProblemSummary[] }>(
        "/api/v1/problems?limit=100",
        session.access_token,
        { cache: "no-store" },
      ),
      apiFetch<{ items: SyncStateItem[] }>("/api/v1/sync", session.access_token, {
        cache: "no-store",
      }),
    ]);
    submissions = subRes.items;
    total = subRes.total;
    problems = probRes.items;
    syncStates = syncRes.items;
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load submissions.";
  }

  const leetcodeSync = syncStates.find((item) => item.provider === "leetcode_public") ?? null;
  const acceptedCount = submissions.filter((s) => s.outcome === "Accepted").length;
  const analysedCount = submissions.filter((s) => s.ingestion_status === "analysed").length;
  const pendingCount = submissions.filter((s) => s.ingestion_status !== "analysed").length;

  return (
    <AppShell>
      <main className="mx-auto max-w-[var(--content-max-w)] space-y-6 px-4 py-6 sm:px-6 lg:space-y-8 lg:px-10 lg:py-8">
        <PageHeader title="Submissions" meta={`${total} recorded`} />

        <MetricStrip
          items={[
            { label: "Total submissions", value: total, tone: "default" },
            { label: "Accepted", value: acceptedCount, tone: "ok" },
            { label: "Code analysed", value: analysedCount, tone: "accent" },
            { label: "Pending analysis", value: pendingCount, tone: pendingCount > 0 ? "warn" : "default" },
          ]}
        />

        {error ? (
          <div
            role="alert"
            className="rounded-[var(--radius-lg)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
          >
            {error}
          </div>
        ) : (
          <SubmissionsHistoryPanel
            accessToken={session.access_token}
            submissions={submissions}
            problems={problems}
            syncState={leetcodeSync}
          />
        )}
      </main>
    </AppShell>
  );
}
