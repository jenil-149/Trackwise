import Link from "next/link";
import { Suspense } from "react";
import { DashboardPanel } from "@/components/dashboard-panel";
import { AppShell } from "@/components/ui/app-shell";
import { PageHeader } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import { requireSession } from "@/lib/supabase/server";
import type {
  AnalyticsResponse,
  LearnerProfileResponse,
  ProfileResponse,
} from "@/types/api";
import { DashboardBodySkeleton, DashboardHeaderSkeleton } from "@/components/dashboard-skeleton";

async function DashboardHeader({ accessToken }: { accessToken: string }) {
  const accountProfile = await apiFetch<ProfileResponse>("/api/v1/me/profile", accessToken, {
    cache: "no-store",
  }).catch(() => null);
  const greetingName = accountProfile?.display_name?.trim() || "learner";

  return (
    <PageHeader
      title={`Welcome back, ${greetingName}`}
      actions={
        <Link
          href="/workout"
          className="tw-pill-primary inline-flex min-h-[36px] items-center px-4 py-1.5"
        >
          Start workout
        </Link>
      }
    />
  );
}

async function DashboardBody({ accessToken }: { accessToken: string }) {
  let profile: LearnerProfileResponse | null = null;
  let analytics: AnalyticsResponse | null = null;
  let error: string | null = null;

  try {
    const [learnerRes, analyticsRes] = await Promise.all([
      apiFetch<LearnerProfileResponse>("/api/v1/learner-profile", accessToken, {
        cache: "no-store",
      }),
      apiFetch<AnalyticsResponse>("/api/v1/analytics?window_days=365", accessToken, {
        cache: "no-store",
      }).catch(() => null),
    ]);
    profile = learnerRes;
    analytics = analyticsRes;
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load dashboard.";
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-[var(--radius-lg)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
      >
        {error}
      </div>
    );
  }

  if (!profile) {
    return null;
  }

  return (
    <DashboardPanel
      accessToken={accessToken}
      profile={profile}
      analytics={analytics}
    />
  );
}

export default async function DashboardPage() {
  const session = await requireSession();

  return (
    <AppShell>
      <main className="mx-auto max-w-[var(--content-max-w)] space-y-6 px-4 py-6 sm:px-6 lg:space-y-8 lg:px-10 lg:py-9">
        <Suspense fallback={<DashboardHeaderSkeleton />}>
          <DashboardHeader accessToken={session.access_token} />
        </Suspense>
        <Suspense fallback={<DashboardBodySkeleton />}>
          <DashboardBody accessToken={session.access_token} />
        </Suspense>
      </main>
    </AppShell>
  );
}
