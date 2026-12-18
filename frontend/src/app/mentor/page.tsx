import { redirect } from "next/navigation";
import { RagChatWorkspace } from "@/components/rag-chat-workspace";
import { AppShell } from "@/components/ui/app-shell";
import { PageHeader } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { ConceptSummary, ProblemSummary } from "@/types/api";

export default async function MentorPage() {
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

  let concepts: ConceptSummary[] = [];
  let problems: ProblemSummary[] = [];
  let error: string | null = null;

  try {
    const [conceptsRes, problemsRes] = await Promise.all([
      apiFetch<{ items: ConceptSummary[] }>("/api/v1/concepts", session.access_token, {
        cache: "no-store",
      }),
      apiFetch<{ items: ProblemSummary[] }>("/api/v1/problems?limit=50", session.access_token, {
        cache: "no-store",
      }),
    ]);
    concepts = conceptsRes.items;
    problems = problemsRes.items;
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load mentor context.";
  }

  return (
    <AppShell userEmail={session.user.email}>
      <main className="mx-auto max-w-[var(--content-max-w)] space-y-6 px-4 py-6 sm:px-6">
        <PageHeader title="RAG Chat" meta="Grounded Q&A" />

        {error ? (
          <div
            role="alert"
            className="rounded-[var(--radius-md)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
          >
            {error}
          </div>
        ) : (
          <RagChatWorkspace
            accessToken={session.access_token}
            concepts={concepts}
            problems={problems}
          />
        )}
      </main>
    </AppShell>
  );
}
