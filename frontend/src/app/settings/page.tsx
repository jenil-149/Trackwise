import { redirect } from "next/navigation";
import { AccountPrivacyPanel } from "@/components/account-privacy-panel";
import { ExtensionConnectPanel } from "@/components/extension-connect-panel";
import { PublicSyncPanel } from "@/components/public-sync-panel";
import { SettingsForm } from "@/components/settings-form";
import { ThemeControl } from "@/components/theme-control";
import { AppShell } from "@/components/ui/app-shell";
import { PageHeader } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { ProfileResponse, SyncStateItem } from "@/types/api";

export default async function SettingsPage() {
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

  let profile: ProfileResponse | null = null;
  let syncStates: SyncStateItem[] = [];
  let error: string | null = null;

  try {
    const [profileRes, syncRes] = await Promise.all([
      apiFetch<ProfileResponse>("/api/v1/me/profile", session.access_token, {
        cache: "no-store",
      }),
      apiFetch<{ items: SyncStateItem[] }>("/api/v1/sync", session.access_token, {
        cache: "no-store",
      }),
    ]);
    profile = profileRes;
    syncStates = syncRes.items;
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load profile preferences.";
  }

  const leetcodeSync = syncStates.find((item) => item.provider === "leetcode_public") ?? null;

  return (
    <AppShell>
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6 lg:space-y-8 lg:px-10 lg:py-8">
        <PageHeader
          title="Profile & Settings"
          meta={profile?.display_name?.trim() ? `Signed in as ${profile.display_name.trim()}` : undefined}
        />

        <PublicSyncPanel accessToken={session.access_token} initialState={leetcodeSync} />

        <section className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-[var(--space-6)]">
          <h2 className="mb-4 text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
            Learning preferences
          </h2>
          {error || !profile ? (
            <p role="alert" className="text-[length:var(--text-sm)] text-[var(--danger)]">
              {error ?? "Unable to load profile."}
            </p>
          ) : (
            <SettingsForm initialProfile={profile} accessToken={session.access_token} />
          )}
        </section>

        <section className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-[var(--space-6)]">
          <ThemeControl />
        </section>

        <section className="space-y-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-[var(--space-6)]">
          <h2 className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]">
            Code retention policy
          </h2>
          <p className="text-[length:var(--text-sm)] leading-[var(--leading-sm)] text-[var(--text-muted)]">
            Code submitted for analysis is checked in memory and never saved or logged. Only summary
            metrics, detected mistake patterns, and your learning history are stored.
          </p>
        </section>

        <ExtensionConnectPanel accessToken={session.access_token} />

        <AccountPrivacyPanel accessToken={session.access_token} />
      </main>
    </AppShell>
  );
}
