import Link from "next/link";
import { redirect } from "next/navigation";
import { DashboardPanel } from "@/components/dashboard-panel";
import { AppShell } from "@/components/ui/app-shell";
import { PageHeader } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { LearnerProfileResponse, WorkoutResponse } from "@/types/api";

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
  let workout: WorkoutResponse | null = null;
  let error: string | null = null;

  try {
    const [profileRes, workoutRes] = await Promise.all([
      apiFetch<LearnerProfileResponse>("/api/v1/learner-profile", session.access_token, {
        cache: "no-store",
      }),
      apiFetch<WorkoutResponse>("/api/v1/workout", session.access_token, {
        cache: "no-store",
      }).catch(() => null),
    ]);
    profile = profileRes;
    workout = workoutRes;
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load learner profile.";
  }

  const greetingName = session.user.email?.split("@")[0] ?? "learner";

  return (
    <AppShell userEmail={session.user.email}>
      <main className="mx-auto max-w-[var(--content-max-w)] space-y-6 px-4 py-6 sm:px-6">
        <PageHeader
          title={`Welcome back, ${greetingName}`}
          meta={
            profile
              ? `${profile.solved_problem_count} solved · ${profile.mastered_problem_count} mastered · ${profile.active_mistake_patterns.length} active mistake(s)`
              : undefined
          }
          actions={
            <Link
              href="/workout"
              className="inline-flex min-h-[var(--control-sm)] items-center rounded-[var(--radius-md)] bg-[var(--accent)] px-3.5 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
            >
              Start workout
            </Link>
          }
        />

        {error ? (
          <div
            role="alert"
            className="rounded-[var(--radius-md)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
          >
            {error}
          </div>
        ) : profile ? (
          <DashboardPanel profile={profile} workout={workout} />
        ) : null}
      </main>
    </AppShell>
  );
}
