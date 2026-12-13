import { redirect } from "next/navigation";
import { AppNav } from "@/components/app-nav";
import { SettingsForm } from "@/components/settings-form";
import { ThemeControl } from "@/components/theme-control";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { ProfileResponse } from "@/types/api";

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
  let error: string | null = null;

  try {
    profile = await apiFetch<ProfileResponse>("/api/v1/me/profile", session.access_token, {
      cache: "no-store",
    });
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load profile preferences.";
  }

  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)]">
      <AppNav userEmail={session.user.email} />

      <main className="mx-auto max-w-3xl space-y-8 px-4 py-8 sm:px-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Settings &amp; privacy</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Manage learning preferences, theme, and transient code-retention rules.
          </p>
        </div>

        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <ThemeControl />
        </section>

        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="mb-4 text-base font-semibold">Learning profile</h2>
          {error || !profile ? (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {error ?? "Unable to load profile."}
            </p>
          ) : (
            <SettingsForm initialProfile={profile} accessToken={session.access_token} />
          )}
        </section>

        <section className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="text-base font-semibold">Code retention policy</h2>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            Trackwise treats submitted source code strictly as a transient analysis payload. Full
            source code is never persisted to PostgreSQL or written to application logs. Only
            structured metadata, AST features, detected mistake patterns, and learning outcomes
            are retained.
          </p>
        </section>
      </main>
    </div>
  );
}
