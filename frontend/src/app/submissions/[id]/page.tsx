import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AnalysisWorkspace } from "@/components/analysis-workspace";
import { AppNav } from "@/components/app-nav";
import { ApiError, apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { SubmissionAnalysisHistory } from "@/types/api";

export default async function SubmissionAnalysisPage({
  params,
}: {
  params: Promise<{ id: string }>;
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

  const { id } = await params;

  let data: SubmissionAnalysisHistory | null = null;
  let error: string | null = null;

  try {
    data = await apiFetch<SubmissionAnalysisHistory>(
      `/api/v1/submissions/${id}/analysis`,
      session.access_token,
      { cache: "no-store" },
    );
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      notFound();
    }
    error = err instanceof Error ? err.message : "Failed to load submission analysis.";
  }

  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)]">
      <AppNav userEmail={session.user.email} />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <Link
              href="/submissions"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Back to submissions</span>
            </Link>
            <h1 className="text-2xl font-semibold tracking-tight">Submission code analysis</h1>
          </div>
          {data ? (
            <Link
              href={`/problems/${data.submission.problem_id}`}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-muted)]"
            >
              Open problem &amp; reflection
            </Link>
          ) : null}
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-[var(--danger)]"
          >
            {error}
          </div>
        ) : null}

        {data ? <AnalysisWorkspace accessToken={session.access_token} initialData={data} /> : null}
      </main>
    </div>
  );
}
