import { redirect } from "next/navigation";
import { MistakeHistoryPanel } from "@/components/mistake-history-panel";
import { AppShell } from "@/components/ui/app-shell";
import { PageHeader } from "@/components/ui/primitives";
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
    <AppShell userEmail={session.user.email}>
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <PageHeader
          title="Mistakes"
          meta={`${data.total_recurring} recurring · ${data.total_observing} observing`}
        />

        {error ? (
          <div
            role="alert"
            className="rounded-[var(--radius-md)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
          >
            {error}
          </div>
        ) : (
          <MistakeHistoryPanel initialData={data} />
        )}
      </main>
    </AppShell>
  );
}
