"use client";

import {
  CaretDown,
  Check,
  CheckCircle,
  Clock,
  Plus,
  Question,
  Target,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { FormattedTimestamp } from "@/components/formatted-timestamp";
import { EmptyState, InfoHint } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type {
  ProblemSummary,
  ReadinessDimensionFeedback,
  ReadinessOverviewResponse,
  ReadinessStatus,
} from "@/types/api";

function ReadinessBadge({ status, score }: { status: ReadinessStatus; score?: number | null }) {
  const scoreLabel = typeof score === "number" ? ` · ${score}/4` : "";
  switch (status) {
    case "ready":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--ok-border)] bg-[var(--ok-soft)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--ok)]">
          <CheckCircle size={15} weight="bold" aria-hidden="true" />
          <span>Ready{scoreLabel}</span>
        </span>
      );
    case "developing":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--accent)]">
          <Clock size={15} weight="bold" aria-hidden="true" />
          <span>Developing{scoreLabel}</span>
        </span>
      );
    case "needs_work":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--warn-border)] bg-[var(--warn-soft)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--warn)]">
          <WarningCircle size={15} weight="bold" aria-hidden="true" />
          <span>Needs work{scoreLabel}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-muted)]">
          <Question size={15} weight="regular" aria-hidden="true" />
          <span>Insufficient evidence</span>
        </span>
      );
  }
}

function ProblemCombobox({
  problems,
  selectedId,
  onSelect,
}: {
  problems: ProblemSummary[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const inputId = useId();
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selectedProblem = useMemo(
    () => problems.find((p) => p.id === selectedId) ?? null,
    [problems, selectedId],
  );

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return problems;
    return problems.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.difficulty.toLowerCase().includes(q),
    );
  }, [problems, query]);

  useEffect(() => {
    function onDocClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  function commitSelection(problem: ProblemSummary) {
    onSelect(problem.id);
    setQuery("");
    setOpen(false);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(0);
        return;
      }
      setActiveIndex((idx) => (filtered.length > 0 ? (idx + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(Math.max(0, filtered.length - 1));
        return;
      }
      setActiveIndex((idx) =>
        filtered.length > 0 ? (idx - 1 + filtered.length) % filtered.length : 0,
      );
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      const target = filtered[activeIndex] ?? filtered[0];
      if (target) commitSelection(target);
    } else if (e.key === "Escape") {
      setOpen(false);
      setQuery("");
    }
  }

  const displayValue = open
    ? query
    : selectedProblem
      ? `${selectedProblem.title} — ${selectedProblem.difficulty === "Unknown" ? "Not classified" : selectedProblem.difficulty}`
      : "";

  return (
    <div ref={containerRef} className="relative">
      <label
        htmlFor={inputId}
        className="mb-1 block text-[length:var(--text-xs)] font-medium text-[var(--text)]"
      >
        Problem
      </label>
      <div className="relative">
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          value={displayValue}
          placeholder="Find a problem..."
          onFocus={() => {
            setOpen(true);
            setQuery("");
            setActiveIndex(0);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          className="min-h-[38px] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] py-1.5 pl-3 pr-9 text-[length:var(--text-sm)] text-[var(--text)]"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Toggle problem options"
          onClick={() => setOpen((prev) => !prev)}
          className="absolute inset-y-0 right-0 flex items-center px-2.5 text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          <CaretDown size={14} aria-hidden="true" />
        </button>
      </div>

      {open ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Problems"
          className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] py-1 shadow-lg"
        >
          {filtered.length === 0 ? (
            <li className="px-3 py-2 text-[length:var(--text-xs)] text-[var(--text-muted)]">
              No matching problems found.
            </li>
          ) : (
            filtered.map((p, idx) => {
              const isSelected = p.id === selectedId;
              const isActive = idx === activeIndex;
              const diffLabel = p.difficulty === "Unknown" ? "Not classified" : p.difficulty;
              return (
                <li
                  key={p.id}
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commitSelection(p);
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[length:var(--text-sm)] ${
                    isActive
                      ? "bg-[var(--accent-soft)] text-[var(--text)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  }`}
                >
                  <span className="truncate font-medium text-[var(--text)]">
                    {p.title}{" "}
                    <span className="font-normal text-[var(--text-muted)]">— {diffLabel}</span>
                  </span>
                  {isSelected ? (
                    <Check size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  ) : null}
                </li>
              );
            })
          )}
        </ul>
      ) : null}
    </div>
  );
}

function DimensionRow({ item }: { item: ReadinessDimensionFeedback }) {
  return (
    <div className="space-y-2.5 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-[length:var(--text-base)] font-semibold text-[var(--text)]">
            {item.label}
          </h3>
          <InfoHint label={`${item.label} criteria`} text={item.rubric_description} />
          <span className="text-[length:var(--text-xs)] tabular-nums text-[var(--text-muted)]">
            {item.evidence_count} evidence
          </span>
        </div>
        <ReadinessBadge status={item.status} score={item.score} />
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] p-3 text-[length:var(--text-xs)] sm:grid-cols-2">
        <div>
          <p className="font-semibold uppercase tracking-wider text-[var(--ok)]">Strengths</p>
          {item.strengths.length > 0 ? (
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[var(--text-secondary)]">
              {item.strengths.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[var(--text-muted)]">No evidence logged yet.</p>
          )}
        </div>

        <div>
          <p className="font-semibold uppercase tracking-wider text-[var(--warn)]">
            Next improvement
          </p>
          {item.gaps.length > 0 ? (
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[var(--text-secondary)]">
              {item.gaps.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          ) : null}
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-[var(--text)]">{item.recommended_next_action}</p>
            {(item.status === "needs_work" || item.status === "developing") ? (
              <Link href="/workout" className="font-semibold text-[var(--accent)] hover:underline">
                Practice now
              </Link>
            ) : null}
          </div>
        </div>
      </div>

      {item.evidence_refs.length > 0 ? (
        <details className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
          <summary className="cursor-pointer font-medium hover:text-[var(--text)]">
            Supporting evidence ({item.evidence_refs.length})
          </summary>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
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

  const [formOpen, setFormOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<string | null>(null);

  const draftKey = problemId ? `trackwise_readiness_draft_${problemId}` : null;

  useEffect(() => {
    if (!draftKey || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as Partial<{
        approachSummary: string;
        correctnessInvariant: string;
        timeComplexity: string;
        spaceComplexity: string;
        edgeCasesInput: string;
        communicationNotes: string;
      }>;
      if (saved.approachSummary !== undefined) setApproachSummary(saved.approachSummary);
      if (saved.correctnessInvariant !== undefined) setCorrectnessInvariant(saved.correctnessInvariant);
      if (saved.timeComplexity !== undefined) setTimeComplexity(saved.timeComplexity);
      if (saved.spaceComplexity !== undefined) setSpaceComplexity(saved.spaceComplexity);
      if (saved.edgeCasesInput !== undefined) setEdgeCasesInput(saved.edgeCasesInput);
      if (saved.communicationNotes !== undefined) setCommunicationNotes(saved.communicationNotes);
      setDraftStatus("Loaded saved explanation draft.");
    } catch {
      // Ignore malformed draft
    }
  }, [draftKey]);

  function handleSaveDraft() {
    if (!draftKey || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        draftKey,
        JSON.stringify({
          approachSummary,
          correctnessInvariant,
          timeComplexity,
          spaceComplexity,
          edgeCasesInput,
          communicationNotes,
        }),
      );
      setDraftStatus("Explanation draft saved locally.");
      setError(null);
    } catch {
      setError("Unable to save draft locally.");
    }
  }

  async function handleAssessSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!problemId) {
      setError("Select a problem before submitting an explanation.");
      return;
    }
    if (sourceCode.trim() && !consentConfirmed) {
      setError("Confirm the code inspection checkbox before submitting source code.");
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="rubric-dimensions-heading"
          className="flex items-center gap-2 text-[length:var(--text-lg)] font-semibold text-[var(--text)]"
        >
          <span>Readiness dimensions</span>
          <InfoHint
            label="Scoring scale"
            text="0-4 scale: 0-1 Needs work, 2-3 Developing, 4 Ready. Insufficient evidence means no explanation is logged yet."
          />
        </h2>
        <button
          type="button"
          aria-expanded={formOpen}
          aria-controls="explain-approach-panel"
          onClick={() => setFormOpen((prev) => !prev)}
          className={`inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-md)] px-4 py-2 text-[length:var(--text-sm)] font-semibold transition ${
            formOpen
              ? "border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-muted)]"
              : "bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          }`}
        >
          {formOpen ? (
            <>
              <X size={15} weight="bold" aria-hidden="true" />
              <span>Close form</span>
            </>
          ) : (
            <>
              <Plus size={15} weight="bold" aria-hidden="true" />
              <span>Add approach reflection</span>
            </>
          )}
        </button>
      </div>

      {formOpen ? (
        <section
          id="explain-approach-panel"
          aria-labelledby="explain-approach-heading"
          className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-5 shadow-[var(--shadow-elevated)]"
        >
          <div className="mb-4 flex items-center gap-2">
            <Target size={18} className="text-[var(--accent)]" aria-hidden="true" />
            <h2
              id="explain-approach-heading"
              className="text-[length:var(--text-base)] font-semibold text-[var(--text)]"
            >
              Explain my approach
            </h2>
          </div>

          <form onSubmit={handleAssessSubmit} className="space-y-4">
              {/* 1. Problem understanding and selection */}
              <fieldset className="space-y-2 border-0 p-0">
                <legend className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  1. Problem selection
                </legend>
                <ProblemCombobox
                  problems={problems}
                  selectedId={problemId}
                  onSelect={(id) => {
                    setDraftStatus(null);
                    setProblemId(id);
                  }}
                />
              </fieldset>

              {/* 2. Approach and reasoning */}
              <fieldset className="space-y-2 border-0 p-0">
                <legend className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  2. Approach &amp; reasoning
                </legend>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="approach-summary"
                      className="mb-1 block text-[length:var(--text-xs)] font-medium text-[var(--text)]"
                    >
                      Approach &amp; why it fits
                    </label>
                    <textarea
                      id="approach-summary"
                      rows={2}
                      value={approachSummary}
                      onChange={(e) => setApproachSummary(e.target.value)}
                      placeholder="e.g. Hash map gives O(1) complement lookup."
                      className="w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 py-1.5 text-[length:var(--text-sm)] text-[var(--text)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="communication-notes"
                      className="mb-1 block text-[length:var(--text-xs)] font-medium text-[var(--text)]"
                    >
                      Walkthrough steps
                    </label>
                    <textarea
                      id="communication-notes"
                      rows={2}
                      value={communicationNotes}
                      onChange={(e) => setCommunicationNotes(e.target.value)}
                      placeholder="e.g. Brute force -> optimal -> dry run"
                      className="w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 py-1.5 text-[length:var(--text-sm)] text-[var(--text)]"
                    />
                  </div>
                </div>
              </fieldset>

              {/* 3. Correctness and edge cases */}
              <fieldset className="space-y-2 border-0 p-0">
                <legend className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  3. Correctness &amp; edge cases
                </legend>
                <div>
                  <label
                    htmlFor="correctness-invariant"
                    className="mb-1 block text-[length:var(--text-xs)] font-medium text-[var(--text)]"
                  >
                    Correctness invariant / base case
                  </label>
                  <input
                    id="correctness-invariant"
                    type="text"
                    value={correctnessInvariant}
                    onChange={(e) => setCorrectnessInvariant(e.target.value)}
                    placeholder="e.g. Map stores all visited indices strictly before i"
                    className="min-h-[36px] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[length:var(--text-sm)] text-[var(--text)]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edge-cases"
                    className="mb-1 block text-[length:var(--text-xs)] font-medium text-[var(--text)]"
                  >
                    Edge cases (comma-separated)
                  </label>
                  <input
                    id="edge-cases"
                    type="text"
                    value={edgeCasesInput}
                    onChange={(e) => setEdgeCasesInput(e.target.value)}
                    placeholder="e.g. empty input, duplicates, negative values"
                    className="min-h-[36px] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[length:var(--text-sm)] text-[var(--text)]"
                  />
                </div>
              </fieldset>

              {/* 4. Complexity analysis */}
              <fieldset className="space-y-2 border-0 p-0">
                <legend className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  4. Complexity analysis
                </legend>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="time-complexity"
                      className="mb-1 block text-[length:var(--text-xs)] font-medium text-[var(--text)]"
                    >
                      Time complexity
                    </label>
                    <input
                      id="time-complexity"
                      type="text"
                      value={timeComplexity}
                      onChange={(e) => setTimeComplexity(e.target.value)}
                      placeholder="O(n)"
                      className="min-h-[36px] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--text)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="space-complexity"
                      className="mb-1 block text-[length:var(--text-xs)] font-medium text-[var(--text)]"
                    >
                      Space complexity
                    </label>
                    <input
                      id="space-complexity"
                      type="text"
                      value={spaceComplexity}
                      onChange={(e) => setSpaceComplexity(e.target.value)}
                      placeholder="O(n)"
                      className="min-h-[36px] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 font-mono text-[length:var(--text-sm)] text-[var(--text)]"
                    />
                  </div>
                </div>

                <details className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2">
                  <summary className="cursor-pointer text-[length:var(--text-xs)] font-medium text-[var(--text)]">
                    Optional: inspect C++ code structure
                  </summary>
                  <div className="mt-2 space-y-2">
                    <textarea
                      id="readiness-source-code"
                      aria-label="Optional C++ code for readability check"
                      rows={3}
                      value={sourceCode}
                      onChange={(e) => setSourceCode(e.target.value)}
                      placeholder="// Optional C++ snippet — discarded right after inspection"
                      className="w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 py-1.5 font-mono text-[length:var(--text-xs)] text-[var(--text)]"
                    />
                    <label className="flex cursor-pointer items-start gap-2 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={consentConfirmed}
                        onChange={(e) => setConsentConfirmed(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        Temporarily check this code for structure signals (never saved or logged).
                      </span>
                    </label>
                  </div>
                </details>
              </fieldset>

              {error ? (
                <p role="alert" className="text-[length:var(--text-xs)] text-[var(--danger)]">
                  {error}
                </p>
              ) : null}
              {draftStatus ? (
                <p aria-live="polite" className="text-[length:var(--text-xs)] text-[var(--text-secondary)]">
                  {draftStatus}
                </p>
              ) : null}
              {notice ? (
                <p aria-live="polite" className="text-[length:var(--text-xs)] text-[var(--ok)]">
                  {notice}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={!problemId}
                  className="min-h-[38px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg)] px-4 py-1.5 text-[length:var(--text-sm)] font-medium text-[var(--text)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
                >
                  Save explanation
                </button>
                <button
                  type="submit"
                  disabled={submitting || !problemId}
                  className="min-h-[38px] rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-1.5 text-[length:var(--text-sm)] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
                >
                  {submitting ? "Evaluating..." : "Save & assess"}
                </button>
              </div>
            </form>
        </section>
      ) : null}

      <section aria-labelledby="rubric-dimensions-heading">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {overview.dimensions.map((dim) => (
            <div
              key={dim.dimension}
              className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-card)] transition duration-150 hover:border-[var(--border-strong)] hover:shadow-[var(--shadow-elevated)]"
            >
              <DimensionRow item={dim} />
            </div>
          ))}
        </div>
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
          <div className="divide-y divide-[var(--border)] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]">
            {overview.recent_assessments.slice(0, 5).map((rec) => (
              <div
                key={rec.id}
                className="space-y-1 px-[var(--space-4)] py-[var(--space-3)] text-[length:var(--text-xs)]"
              >
                <div className="flex items-center justify-between gap-2 text-[var(--text-muted)]">
                  <span className="capitalize">{rec.source_trigger.replace(/_/g, " ")}</span>
                  <FormattedTimestamp iso={rec.created_at} />
                </div>
                {rec.gaps.length > 0 ? (
                  <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">
                    Top gap: {rec.gaps[0]}
                  </p>
                ) : (
                  <p className="text-[length:var(--text-sm)] text-[var(--brand-strong)]">
                    All evaluated dimensions solid
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
