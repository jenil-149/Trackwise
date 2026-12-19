import { ArrowLeft, ArrowSquareOut } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/ui/app-shell";
import { FormattedTimestamp } from "@/components/formatted-timestamp";
import { ManualSubmissionForm } from "@/components/manual-submission-form";
import { MentorDrawer } from "@/components/mentor-drawer";
import { ReflectionForm } from "@/components/reflection-form";
import { OutcomeBadge, ProblemStatusBadge } from "@/components/status-badge";
import { apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type {
  PracticeEventResponse,
  ProblemDetail,
  SubmissionResponse,
} from "@/types/api";

export default async function ProblemDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  if (!getSupabasePublicConfig()) {
    redirect("/login?setup=missing_env");
  }
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) {
    redirect("/login");
  }

  let problem: ProblemDetail | null = null;
  let submissions: SubmissionResponse[] = [];
  let events: PracticeEventResponse[] = [];
  let loadError: string | null = null;

  try {
    const [probRes, subRes, evRes] = await Promise.all([
      apiFetch<ProblemDetail>(`/api/v1/problems/${id}`, session.access_token, {
        cache: "no-store",
      }),
      apiFetch<{ items: SubmissionResponse[] }>(
        `/api/v1/submissions?problem_id=${id}`,
        session.access_token,
        { cache: "no-store" },
      ),
      apiFetch<{ items: PracticeEventResponse[] }>(
        `/api/v1/practice-events?problem_id=${id}`,
        session.access_token,
        { cache: "no-store" },
      ),
    ]);
    problem = probRes;
    submissions = subRes.items;
    events = evRes.items;
  } catch (err) {
    loadError = err instanceof Error ? err.message : "Failed to load problem details.";
  }

  return (
    <AppShell>
      <main className="mx-auto max-w-[var(--content-max-w)] space-y-6 px-4 py-6 sm:px-6 lg:space-y-8 lg:px-10 lg:py-8">
        <Link
          href="/problems"
          className="inline-flex items-center gap-1.5 text-sm text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          <span>Back to catalogue</span>
        </Link>

        {loadError || !problem ? (
          <div
            role="alert"
            className="rounded-[var(--radius-md)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
          >
            {loadError ?? "Problem not found."}
          </div>
        ) : (
          <>
            <section className="flex flex-col gap-4 border-b border-[var(--border)] pb-6 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl font-semibold tracking-tight">{problem.title}</h1>
                  <ProblemStatusBadge status={problem.user_status} />
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
                  <span>{problem.difficulty}</span>
                  <span>{problem.provider}</span>
                  {problem.concepts.map((c) => (
                    <span
                      key={c.id}
                      className="rounded border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5"
                    >
                      {c.name}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <MentorDrawer
                  accessToken={session.access_token}
                  problemId={problem.id}
                  problemTitle={problem.title}
                  submissionId={submissions[0]?.id ?? null}
                />
                {problem.external_url ? (
                  <a
                    href={problem.external_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-muted)]"
                  >
                    <span>Open on platform</span>
                    <ArrowSquareOut size={15} aria-hidden="true" />
                  </a>
                ) : null}
              </div>
            </section>

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="space-y-8 lg:col-span-7">
                <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
                  <ManualSubmissionForm problemId={problem.id} accessToken={session.access_token} />
                </section>

                <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
                  <ReflectionForm
                    problemId={problem.id}
                    submissionId={submissions[0]?.id ?? null}
                    accessToken={session.access_token}
                  />
                </section>
              </div>

              <aside className="space-y-6 lg:col-span-5">
                <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
                  <h2 className="text-sm font-semibold">Recent attempts</h2>
                  {submissions.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)]">No attempts recorded yet.</p>
                  ) : (
                    <ul className="divide-y divide-[var(--border)]">
                      {submissions.map((sub) => (
                        <li key={sub.id} className="flex items-center justify-between gap-3 py-2.5">
                          <div>
                            <OutcomeBadge outcome={sub.outcome} />
                            <p className="mt-0.5 font-mono text-xs text-[var(--text-muted)]">
                              {sub.language} · {sub.provider} · {sub.ingestion_status}
                            </p>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                              <FormattedTimestamp iso={sub.submitted_at} mode="date" />
                            </span>
                            <Link
                              href={`/submissions/${sub.id}`}
                              className="text-xs font-medium text-[var(--accent)] hover:underline"
                            >
                              {sub.ingestion_status === "analysed" ? "View" : "Analyse"}
                            </Link>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
                  <h2 className="text-sm font-semibold">Recent reflections</h2>
                  {events.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)]">
                      No reflections logged yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--border)]">
                      {events.map((ev) => (
                        <li key={ev.id} className="space-y-1 py-2.5 text-xs">
                          <div className="flex items-center justify-between font-mono">
                            <span className="font-medium text-[var(--text)]">
                              {ev.independence_status}
                            </span>
                            <span className="tabular-nums text-[var(--text-muted)]">
                              Confidence {ev.confidence_score}/5
                            </span>
                          </div>
                          {ev.notes ? (
                            <p className="text-[var(--text-muted)]">{ev.notes}</p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </aside>
            </div>
          </>
        )}
      </main>
    </AppShell>
  );
}
