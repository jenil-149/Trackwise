import { redirect } from "next/navigation";
import { AppShell } from "@/components/ui/app-shell";
import { PageHeader } from "@/components/ui/primitives";
import { WorkoutPanel } from "@/components/workout-panel";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { WorkoutResponse } from "@/types/api";

export default async function WorkoutPage() {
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

  let workout: WorkoutResponse | null = null;
  let error: string | null = null;

  try {
    workout = await apiFetch<WorkoutResponse>("/api/v1/workout", session.access_token, {
      cache: "no-store",
    });
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load adaptive workout.";
  }

  return (
    <AppShell>
      <main className="mx-auto max-w-[var(--content-max-w)] space-y-6 px-4 py-6 sm:px-6 lg:space-y-8 lg:px-10 lg:py-8">
        <PageHeader
          title="Adaptive Workout"
          meta={
            workout
              ? `Daily limit: ${workout.daily_workload_limit} problem${workout.daily_workload_limit === 1 ? "" : "s"}`
              : undefined
          }
        />

        {error ? (
          <div
            role="alert"
            className="rounded-[var(--radius-lg)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
          >
            {error}
          </div>
        ) : workout ? (
          <WorkoutPanel accessToken={session.access_token} initialWorkout={workout} />
        ) : null}
      </main>
    </AppShell>
  );
}
