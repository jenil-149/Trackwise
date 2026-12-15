import { redirect } from "next/navigation";
import { AnalyticsPanel } from "@/components/analytics-panel";
import { AppNav } from "@/components/app-nav";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { AnalyticsResponse } from "@/types/api";

export default async function AnalyticsPage() {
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

  let analytics: AnalyticsResponse | null = null;
  let error: string | null = null;

  try {
    analytics = await apiFetch<AnalyticsResponse>(
      "/api/v1/analytics?window_days=30",
      session.access_token,
      { cache: "no-store" },
    );
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load analytics.";
  }

  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)]">
      <AppNav userEmail={session.user.email} />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Progress analytics</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Aggregated practice independence, concept mastery counts, mistake progression, and
            workout adherence.
          </p>
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-[var(--danger)]"
          >
            {error}
          </div>
        ) : analytics ? (
          <AnalyticsPanel accessToken={session.access_token} initialAnalytics={analytics} />
        ) : null}
      </main>
    </div>
  );
}
