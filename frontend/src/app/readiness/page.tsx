import { redirect } from "next/navigation";
import { ReadinessWorkspace } from "@/components/readiness-workspace";
import { AppShell } from "@/components/ui/app-shell";
import { PageHeader } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { ProblemSummary, ReadinessOverviewResponse } from "@/types/api";

export default async function ReadinessPage() {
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

  let overview: ReadinessOverviewResponse | null = null;
  let problems: ProblemSummary[] = [];
  let error: string | null = null;

  try {
    const [readinessRes, problemRes] = await Promise.all([
      apiFetch<ReadinessOverviewResponse>("/api/v1/readiness", session.access_token, {
        cache: "no-store",
      }),
      apiFetch<{ items: ProblemSummary[] }>("/api/v1/problems?limit=50", session.access_token, {
        cache: "no-store",
      }),
    ]);
    overview = readinessRes;
    problems = problemRes.items;
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load interview readiness rubric.";
  }

  return (
    <AppShell userEmail={session.user.email}>
      <main className="mx-auto max-w-[var(--content-max-w)] space-y-6 px-4 py-6 sm:px-6">
        <PageHeader title="Interview Readiness" meta="PRD 7.11 rubric" />

        {error || !overview ? (
          <div
            role="alert"
            className="rounded-[var(--radius-md)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
          >
            {error ?? "Unable to load interview readiness."}
          </div>
        ) : (
          <ReadinessWorkspace
            accessToken={session.access_token}
            initialOverview={overview}
            problems={problems}
          />
        )}
      </main>
    </AppShell>
  );
}
