import { redirect } from "next/navigation";
import { AnalyticsPanel } from "@/components/analytics-panel";
import { AppShell } from "@/components/ui/app-shell";
import { PageHeader } from "@/components/ui/primitives";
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
    <AppShell userEmail={session.user.email}>
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <PageHeader title="Analytics" />

        {error ? (
          <div
            role="alert"
            className="rounded-[var(--radius-md)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
          >
            {error}
          </div>
        ) : analytics ? (
          <AnalyticsPanel accessToken={session.access_token} initialAnalytics={analytics} />
        ) : null}
      </main>
    </AppShell>
  );
}
