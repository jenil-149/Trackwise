import { redirect } from "next/navigation";
import { CatalogueWorkspace } from "@/components/catalogue-workspace";
import { AppShell } from "@/components/ui/app-shell";
import { PageHeader } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import { buildProblemsApiQuery, parseCatalogueSearchParams } from "@/lib/catalogue";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { ConceptSummary, ProblemSummary } from "@/types/api";

interface ProblemListResult {
  items: ProblemSummary[];
  total: number;
  limit: number;
  offset: number;
}

export default async function ProblemsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    difficulty?: string;
    concept?: string;
    status?: string;
    page?: string;
    limit?: string;
  }>;
}) {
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

  const rawParams = await searchParams;
  const state = parseCatalogueSearchParams(rawParams);

  let data: ProblemListResult = {
    items: [],
    total: 0,
    limit: state.limit,
    offset: state.offset,
  };
  let concepts: ConceptSummary[] = [];
  let fetchError: string | null = null;

  try {
    const [problemsRes, conceptsRes] = await Promise.all([
      apiFetch<ProblemListResult>(
        `/api/v1/problems?${buildProblemsApiQuery(state)}`,
        session.access_token,
        { cache: "no-store" },
      ),
      apiFetch<{ items: ConceptSummary[] }>("/api/v1/concepts", session.access_token, {
        cache: "no-store",
      }),
    ]);
    data = problemsRes;
    concepts = conceptsRes.items;
  } catch (err) {
    fetchError =
      err instanceof Error
        ? err.message
        : "Unable to load problem catalogue from the backend API.";
  }

  return (
    <AppShell>
      <main className="mx-auto max-w-[var(--content-max-w)] space-y-6 px-4 py-6 sm:px-6 lg:space-y-8 lg:px-10 lg:py-8">
        <PageHeader
          title="Problem Catalogue"
          meta={`${data.total} problem${data.total === 1 ? "" : "s"}`}
        />

        {fetchError ? (
          <div
            role="alert"
            className="rounded-[var(--radius-lg)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
          >
            {fetchError}
          </div>
        ) : (
          <CatalogueWorkspace
            problems={data.items}
            concepts={concepts}
            total={data.total}
            state={state}
          />
        )}
      </main>
    </AppShell>
  );
}
