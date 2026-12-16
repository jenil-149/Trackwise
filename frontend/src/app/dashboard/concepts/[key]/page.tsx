import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/ui/app-shell";
import { FormattedTimestamp } from "@/components/formatted-timestamp";
import {
  ConceptMasteryBadge,
  MistakeStatusBadge,
  ProblemStatusBadge,
} from "@/components/status-badge";
import { ApiError, apiFetch } from "@/lib/api";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import type { ConceptDetailResponse } from "@/types/api";

export default async function ConceptDetailPage({
  params,
}: {
  params: Promise<{ key: string }>;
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

  const { key } = await params;
  let detail: ConceptDetailResponse | null = null;
  let error: string | null = null;

  try {
    detail = await apiFetch<ConceptDetailResponse>(
      `/api/v1/learner-profile/concepts/${encodeURIComponent(key)}`,
      session.access_token,
      { cache: "no-store" },
    );
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      notFound();
    }
    error = err instanceof Error ? err.message : "Failed to load concept detail.";
  }

  return (
    <AppShell userEmail={session.user.email}>
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Dashboard</span>
        </Link>

        {error ? (
          <div
            role="alert"
            className="rounded-[var(--radius-md)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--danger)]"
          >
            {error}
          </div>
        ) : null}

        {detail ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="space-y-1">
                <h1 className="text-2xl font-semibold tracking-tight">{detail.concept.name}</h1>
                {detail.concept.description ? (
                  <p className="text-sm text-[var(--text-muted)]">{detail.concept.description}</p>
                ) : null}
                <p className="font-mono text-xs text-[var(--text-muted)]">
                  Rule version: {detail.mastery.rule_version}
                </p>
              </div>
              <ConceptMasteryBadge state={detail.mastery.mastery_state} />
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <section
                aria-labelledby="history-heading"
                className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-6"
              >
                <h2 id="history-heading" className="text-base font-semibold">
                  Mastery transition timeline
                </h2>
                {detail.history.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    No state transitions recorded yet for this concept.
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--border)]">
                    {detail.history.map((h) => (
                      <li key={h.id} className="space-y-1.5 py-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-semibold">
                            {h.previous_state ?? "uninitialized"} -&gt; {h.new_state}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--text-muted)]">
                            <FormattedTimestamp iso={h.recorded_at} mode="datetime" />
                          </span>
                        </div>
                        <p className="text-[var(--text-muted)]">{h.reason}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section
                aria-labelledby="evidence-heading"
                className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-6"
              >
                <h2 id="evidence-heading" className="text-base font-semibold">
                  Recent traceable evidence ledger
                </h2>
                {detail.recent_evidence.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    No submissions, reflections, or code checks recorded for this concept yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--border)]">
                    {detail.recent_evidence.map((ev, idx) => (
                      <li
                        key={ev.id ?? `${ev.source_type}-${ev.source_id}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                      >
                        <div>
                          <p className="font-mono font-medium">
                            {ev.source_type}: {ev.signal_kind}
                          </p>
                          <p className="font-mono text-[11px] text-[var(--text-muted)]">
                            <FormattedTimestamp iso={ev.event_at} mode="datetime" />
                          </p>
                        </div>
                        <span className="font-mono tabular-nums text-[var(--text-muted)]">
                          w={ev.weight.toFixed(2)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            <section
              aria-labelledby="concept-problems-heading"
              className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
            >
              <h2 id="concept-problems-heading" className="text-base font-semibold">
                Mapped problems ({detail.problems.length})
              </h2>
              {detail.problems.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">
                  No catalogued problems mapped to this concept yet.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {detail.problems.map((p) => (
                    <li
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                    >
                      <div>
                        <Link
                          href={`/problems/${p.id}`}
                          className="font-medium hover:text-[var(--accent)] hover:underline"
                        >
                          {p.title}
                        </Link>
                        <p className="font-mono text-xs text-[var(--text-muted)]">
                          {p.difficulty} · {p.slug}
                        </p>
                      </div>
                      <ProblemStatusBadge status={p.user_status} />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {detail.related_mistakes.length > 0 ? (
              <section
                aria-labelledby="concept-mistakes-heading"
                className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
              >
                <h2 id="concept-mistakes-heading" className="text-base font-semibold">
                  Related recurring mistakes
                </h2>
                <ul className="divide-y divide-[var(--border)]">
                  {detail.related_mistakes.map((m) => (
                    <li
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <span className="font-mono font-semibold">
                        {m.pattern_label || m.pattern_code}
                      </span>
                      <MistakeStatusBadge status={m.status} />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : null}
      </main>
    </AppShell>
  );
}
