import { redirect } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { DashboardPanel } from "@/components/dashboard-panel";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { LearnerProfileResponse } from "@/types/api";

export default async function DashboardPage() {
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

  let profile: LearnerProfileResponse | null = null;
  let error: string | null = null;

  try {
    profile = await apiFetch<LearnerProfileResponse>("/api/v1/learner-profile", session.access_token, {
      cache: "no-store",
    });
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load learner profile.";
  }

  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)]">
      <AppNav userEmail={session.user.email} />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Mastery dashboard</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Deterministic concept mastery derived from verified practice, explanations, and mistake
            progression.
          </p>
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-[var(--danger)]"
          >
            {error}
          </div>
        ) : profile ? (
          <DashboardPanel profile={profile} />
        ) : null}
      </main>
    </div>
  );
}
