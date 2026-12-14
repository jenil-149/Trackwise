import { redirect } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { MistakeHistoryPanel } from "@/components/mistake-history-panel";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { MistakeListResponse } from "@/types/api";

export default async function MistakesPage() {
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

  let data: MistakeListResponse = {
    recurring: [],
    observing: [],
    total_recurring: 0,
    total_observing: 0,
  };
  let error: string | null = null;

  try {
    data = await apiFetch<MistakeListResponse>("/api/v1/mistakes", session.access_token, {
      cache: "no-store",
    });
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load mistake history.";
  }

  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)]">
      <AppNav userEmail={session.user.email} />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Mistake memory</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Recurring patterns tracked across distinct coding attempts, separate from one-off
            sightings.
          </p>
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-[var(--danger)]"
          >
            {error}
          </div>
        ) : (
          <MistakeHistoryPanel initialData={data} />
        )}
      </main>
    </div>
  );
}
