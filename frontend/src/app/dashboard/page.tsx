import Link from "next/link";
import { redirect } from "next/navigation";
import { DashboardPanel } from "@/components/dashboard-panel";
import { AppShell } from "@/components/ui/app-shell";
import { PageHeader } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type {
  AnalyticsResponse,
  LearnerProfileResponse,
  ProfileResponse,
  WorkoutResponse,
} from "@/types/api";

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

  let accountProfile: ProfileResponse | null = null;
  let profile: LearnerProfileResponse | null = null;
  let workout: WorkoutResponse | null = null;
  let analytics: AnalyticsResponse | null = null;
  let error: string | null = null;

  try {
    const [accountRes, learnerRes, workoutRes, analyticsRes] = await Promise.all([
      apiFetch<ProfileResponse>("/api/v1/me/profile", session.access_token, {
        cache: "no-store",
      }).catch(() => null),
      apiFetch<LearnerProfileResponse>("/api/v1/learner-profile", session.access_token, {
        cache: "no-store",
      }),
      apiFetch<WorkoutResponse>("/api/v1/workout", session.access_token, {
        cache: "no-store",
      }).catch(() => null),
      apiFetch<AnalyticsResponse>("/api/v1/analytics?window_days=365", session.access_token, {
        cache: "no-store",
      }).catch(() => null),
    ]);
    accountProfile = accountRes;
    profile = learnerRes;
    workout = workoutRes;
    analytics = analyticsRes;
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load dashboard.";
  }

  const greetingName = accountProfile?.display_name?.trim() || "learner";

  return (
    <AppShell>
      <main className="mx-auto max-w-[var(--content-max-w)] space-y-6 px-4 py-6 sm:px-6 lg:space-y-8 lg:px-10 lg:py-8">
        <PageHeader
          title={`Welcome back, ${greetingName}`}
          actions={
            <Link
              href="/workout"
              className="inline-flex min-h-[var(--control-sm)] items-center rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-[length:var(--text-sm)] font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
            >
              Start workout
            </Link>
          }
        />

        {error ? (
          <div
            role="alert"
            className="rounded-[var(--radius-lg)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
          >
            {error}
          </div>
        ) : profile ? (
          <DashboardPanel
            accessToken={session.access_token}
            profile={profile}
            workout={workout}
            analytics={analytics}
          />
        ) : null}
      </main>
    </AppShell>
  );
}
