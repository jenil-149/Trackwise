"use client";

import {
  CheckCircle,
  CircleHalf,
  Info,
  Question,
  Target,
  WarningCircle,
} from "@phosphor-icons/react";
import { useState } from "react";
import { FormattedTimestamp } from "@/components/formatted-timestamp";
import { EmptyState, MetricStrip } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type {
  ProblemSummary,
  ReadinessDimensionFeedback,
  ReadinessOverviewResponse,
  ReadinessStatus,
} from "@/types/api";

function ReadinessBadge({ status, score }: { status: ReadinessStatus; score: number | null }) {
  const scoreLabel = score === null ? "" : ` · ${score}/4`;
  switch (status) {
    case "ready":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--ok-border)] bg-[var(--ok-soft)] px-2.5 py-1 font-mono text-[length:var(--text-xs)] font-medium text-[var(--ok)]">
          <CheckCircle size={15} weight="bold" aria-hidden="true" />
          <span>Ready{scoreLabel}</span>
        </span>
      );
    case "developing":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 font-mono text-[length:var(--text-xs)] font-medium text-[var(--accent)]">
          <CircleHalf size={15} weight="bold" aria-hidden="true" />
          <span>Developing{scoreLabel}</span>
        </span>
      );
    case "needs_work":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--warn-border)] bg-[var(--warn-soft)] px-2.5 py-1 font-mono text-[length:var(--text-xs)] font-medium text-[var(--warn)]">
          <WarningCircle size={15} weight="bold" aria-hidden="true" />
          <span>Needs work{scoreLabel}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1 font-mono text-[length:var(--text-xs)] font-medium text-[var(--text-muted)]">
          <Question size={15} weight="regular" aria-hidden="true" />
          <span>Insufficient evidence</span>
        </span>
      );
  }
}

function DimensionRow({ item }: { item: ReadinessDimensionFeedback }) {
  return (
    <div className="space-y-3 px-[var(--space-4)] py-[var(--space-4)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[length:var(--text-base)] font-semibold text-[var(--text)]">
              {item.label}
            </h3>
            <span className="font-mono text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
              {item.evidence_count} signal(s)
            </span>
          </div>
          <p className="max-w-[var(--measure-prose)] text-[length:var(--text-sm)] text-[var(--text-secondary)]">
            {item.rubric_description}
          </p>
        </div>
        <ReadinessBadge status={item.status} score={item.score} />
      </div>

      <div className="grid grid-cols-1 gap-3 text-[length:var(--text-sm)] sm:grid-cols-2">
        <div>
          <p className="text-[length:var(--text-xs)] font-semibold uppercase tracking-wider text-[var(--ok)]">
            Strengths
          </p>
          {item.strengths.length > 0 ? (
            <ul className="mt-1 list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
              {item.strengths.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[var(--text-muted)]">No verified strengths logged yet.</p>
          )}
        </div>

        <div>
          <p className="text-[length:var(--text-xs)] font-semibold uppercase tracking-wider text-[var(--warn)]">
            Gaps &amp; next action
          </p>
          {item.gaps.length > 0 ? (
            <ul className="mt-1 list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
              {item.gaps.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          ) : null}
          <p className="mt-1.5 font-medium text-[var(--text)]">{item.recommended_next_action}</p>
        </div>
      </div>

      {item.evidence_refs.length > 0 ? (
        <details className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
          <summary className="cursor-pointer font-mono hover:text-[var(--text)]">
            Inspect supporting evidence ({item.evidence_refs.length})
          </summary>
          <ul className="mt-1.5 flex flex-wrap gap-2 font-mono">
            {item.evidence_refs.map((ref) => (
              <li
                key={ref}
                className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5"
              >
                {ref}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

export function ReadinessWorkspace({
  accessToken,
  initialOverview,
  problems,
}: {
  accessToken: string;
  initialOverview: ReadinessOverviewResponse;
  problems: ProblemSummary[];
}) {
  const [overview, setOverview] = useState<ReadinessOverviewResponse>(initialOverview);
  const [problemId, setProblemId] = useState<string>(problems[0]?.id ?? "");
  const [approachSummary, setApproachSummary] = useState("");
  const [correctnessInvariant, setCorrectnessInvariant] = useState("");
  const [timeComplexity, setTimeComplexity] = useState("");
  const [spaceComplexity, setSpaceComplexity] = useState("");
  const [edgeCasesInput, setEdgeCasesInput] = useState("");
  const [communicationNotes, setCommunicationNotes] = useState("");
  const [sourceCode, setSourceCode] = useState("");
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleAssessSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!problemId) {
      setError("Select a problem from the catalogue before submitting an explanation.");
      return;
    }
    if (sourceCode.trim() && !consentConfirmed) {
      setError("Confirm the transient code inspection consent box before submitting source code.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);

    try {
      const edgeCases = edgeCasesInput
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);

      const updated = await apiFetch<ReadinessOverviewResponse>(
        "/api/v1/readiness/assess",
        accessToken,
        {
          method: "POST",
          body: JSON.stringify({
            problem_id: problemId,
            source_trigger: "web_explanation",
            approach_summary: approachSummary.trim() || null,
            correctness_invariant: correctnessInvariant.trim() || null,
            time_complexity: timeComplexity.trim() || null,
            space_complexity: spaceComplexity.trim() || null,
            edge_cases: edgeCases,
            communication_notes: communicationNotes.trim() || null,
            source_code: sourceCode.trim() ? sourceCode : null,
            language: "cpp",
            consent_confirmed: sourceCode.trim() ? consentConfirmed : false,
          }),
        },
      );
      setOverview(updated);
      setSourceCode("");
      setConsentConfirmed(false);
      setNotice("Explanation assessed and added to your dimension evidence.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to assess explanation.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-[var(--space-4)] py-[var(--space-3)] text-[length:var(--text-sm)] text-[var(--text-secondary)]">
        <Info size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <p className="max-w-[var(--measure-prose)]">{overview.disclaimer}</p>
      </div>

      <MetricStrip
        items={[
          { label: "Ready", value: overview.ready_count, tone: "ok" },
          { label: "Developing", value: overview.developing_count, tone: "accent" },
          {
            label: "Needs work",
            value: overview.needs_work_count,
            tone: overview.needs_work_count > 0 ? "warn" : "default",
          },
          {
            label: "Insufficient evidence",
            value: overview.insufficient_evidence_count,
            tone: "default",
          },
        ]}
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section aria-labelledby="rubric-dimensions-heading" className="space-y-3 xl:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="rubric-dimensions-heading"
              className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
            >
              8 Readiness dimensions
            </h2>
            <span className="font-mono text-[length:var(--text-xs)] text-[var(--text-muted)]">
              {overview.rubric_version}
            </span>
          </div>

          <div className="divide-y divide-[var(--border)] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]">
            {overview.dimensions.map((dim) => (
              <DimensionRow key={dim.dimension} item={dim} />
            ))}
          </div>
        </section>

        <div className="space-y-6 xl:col-span-5">
          <section
            aria-labelledby="explain-approach-heading"
            className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-[var(--space-6)]"
          >
            <div className="mb-4 flex items-center gap-2">
              <Target size={20} className="text-[var(--accent)]" aria-hidden="true" />
              <h2
                id="explain-approach-heading"
                className="text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
              >
                Explain my approach
              </h2>
            </div>

            <form onSubmit={handleAssessSubmit} className="space-y-3.5">
              <div className="space-y-1">
                <label
                  htmlFor="readiness-problem"
                  className="block text-[length:var(--text-sm)] font-medium text-[var(--text)]"
                >
                  Problem
                </label>
                <select
                  id="readiness-problem"
                  value={problemId}
                  onChange={(e) => setProblemId(e.target.value)}
                  className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] text-[length:var(--text-sm)] text-[var(--text)]"
                >
                  {problems.length === 0 ? (
                    <option value="">No catalogue problems loaded</option>
                  ) : (
                    problems.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} ({p.difficulty})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="approach-summary"
                  className="block text-[length:var(--text-sm)] font-medium text-[var(--text)]"
                >
                  Approach &amp; why it fits
                </label>
                <textarea
                  id="approach-summary"
                  rows={2}
                  value={approachSummary}
                  onChange={(e) => setApproachSummary(e.target.value)}
                  placeholder="e.g. Use a hash map because checking complements takes O(1) per element..."
                  className="w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] py-2 text-[length:var(--text-sm)] text-[var(--text)]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="correctness-invariant"
                  className="block text-[length:var(--text-sm)] font-medium text-[var(--text)]"
                >
                  Correctness invariant / base case
                </label>
                <textarea
                  id="correctness-invariant"
                  rows={2}
                  value={correctnessInvariant}
                  onChange={(e) => setCorrectnessInvariant(e.target.value)}
                  placeholder="e.g. Invariant: map holds all seen indices strictly before i..."
                  className="w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] py-2 text-[length:var(--text-sm)] text-[var(--text)]"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label
                    htmlFor="time-complexity"
                    className="block text-[length:var(--text-sm)] font-medium text-[var(--text)]"
                  >
                    Time complexity
                  </label>
                  <input
                    id="time-complexity"
                    type="text"
                    value={timeComplexity}
                    onChange={(e) => setTimeComplexity(e.target.value)}
                    placeholder="O(n)"
                    className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] font-mono text-[length:var(--text-sm)] text-[var(--text)]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="space-complexity"
                    className="block text-[length:var(--text-sm)] font-medium text-[var(--text)]"
                  >
                    Space complexity
                  </label>
                  <input
                    id="space-complexity"
                    type="text"
                    value={spaceComplexity}
                    onChange={(e) => setSpaceComplexity(e.target.value)}
                    placeholder="O(n)"
                    className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] font-mono text-[length:var(--text-sm)] text-[var(--text)]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="edge-cases"
                  className="block text-[length:var(--text-sm)] font-medium text-[var(--text)]"
                >
                  Edge cases (comma-separated)
                </label>
                <input
                  id="edge-cases"
                  type="text"
                  value={edgeCasesInput}
                  onChange={(e) => setEdgeCasesInput(e.target.value)}
                  placeholder="empty input, single element, duplicate values"
                  className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] text-[length:var(--text-sm)] text-[var(--text)]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="communication-notes"
                  className="block text-[length:var(--text-sm)] font-medium text-[var(--text)]"
                >
                  Walkthrough sequence notes
                </label>
                <textarea
                  id="communication-notes"
                  rows={2}
                  value={communicationNotes}
                  onChange={(e) => setCommunicationNotes(e.target.value)}
                  placeholder="How you structure brute force -> optimal tradeoff -> dry run..."
                  className="w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] py-2 text-[length:var(--text-sm)] text-[var(--text)]"
                />
              </div>

              <details className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-muted)] p-3">
                <summary className="cursor-pointer text-[length:var(--text-sm)] font-medium text-[var(--text)]">
                  Optional: check C++ readability &amp; decomposition transiently
                </summary>
                <div className="mt-3 space-y-2.5">
                  <textarea
                    id="readiness-source-code"
                    aria-label="Optional C++ code for transient readability inspection"
                    rows={4}
                    value={sourceCode}
                    onChange={(e) => setSourceCode(e.target.value)}
                    placeholder="// Optional C++ snippet — analysed in memory and immediately discarded"
                    className="w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] py-2 font-mono text-[length:var(--text-xs)] text-[var(--text)]"
                  />
                  <label className="flex cursor-pointer items-start gap-2 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={consentConfirmed}
                      onChange={(e) => setConsentConfirmed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      Check this C++ snippet transiently in memory for readability &amp; decomposition
                      signals (never stored or logged).
                    </span>
                  </label>
                </div>
              </details>

              {error ? (
                <p role="alert" className="text-[length:var(--text-sm)] text-[var(--danger)]">
                  {error}
                </p>
              ) : null}
              {notice ? (
                <p aria-live="polite" className="text-[length:var(--text-sm)] text-[var(--ok)]">
                  {notice}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={submitting || !problemId}
                className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-[length:var(--text-sm)] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {submitting ? "Evaluating explanation..." : "Assess explanation readiness"}
              </button>
            </form>
          </section>

          <section aria-labelledby="recent-assessments-heading" className="space-y-3">
            <h2
              id="recent-assessments-heading"
              className="text-[length:var(--text-base)] font-semibold text-[var(--text)]"
            >
              Recent explanation assessments
            </h2>
            {overview.recent_assessments.length === 0 ? (
              <EmptyState title="No explanation assessments recorded yet" />
            ) : (
              <div className="divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)]">
                {overview.recent_assessments.slice(0, 5).map((rec) => (
                  <div
                    key={rec.id}
                    className="space-y-1 px-[var(--space-4)] py-[var(--space-3)] text-[length:var(--text-xs)]"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[var(--text-muted)]">
                      <span>{rec.source_trigger}</span>
                      <FormattedTimestamp iso={rec.created_at} />
                    </div>
                    {rec.gaps.length > 0 ? (
                      <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">
                        Top gap: {rec.gaps[0]}
                      </p>
                    ) : (
                      <p className="text-[length:var(--text-sm)] text-[var(--ok)]">
                        All evaluated dimensions solid
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
