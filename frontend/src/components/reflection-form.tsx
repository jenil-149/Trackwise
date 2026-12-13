"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api";
import {
  CONFIDENCE_RUBRIC,
  type IndependenceStatus,
  type PracticeEventResponse,
} from "@/types/api";

interface ReflectionFormProps {
  problemId: string;
  submissionId?: string | null;
  accessToken: string;
  onSaved?: (event: PracticeEventResponse) => void;
}

const INDEPENDENCE_OPTIONS: Array<{ value: IndependenceStatus; label: string }> = [
  { value: "independent", label: "Solved independently" },
  { value: "hint_assisted", label: "Used hints" },
  { value: "solution_assisted", label: "Viewed editorial or solution" },
  { value: "external_help", label: "Used external help" },
];

export function ReflectionForm({
  problemId,
  submissionId = null,
  accessToken,
  onSaved,
}: ReflectionFormProps) {
  const [independence, setIndependence] = useState<IndependenceStatus>("independent");
  const [confidence, setConfidence] = useState<number>(3);
  const [hintsUsedCount, setHintsUsedCount] = useState<number>(0);
  const [editorialViewed, setEditorialViewed] = useState(false);
  const [solutionViewed, setSolutionViewed] = useState(false);
  const [externalHelpUsed, setExternalHelpUsed] = useState(false);
  const [canExplainApproach, setCanExplainApproach] = useState(true);
  const [canExplainComplexity, setCanExplainComplexity] = useState(true);
  const [canExplainEdgeCases, setCanExplainEdgeCases] = useState(false);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSavedNotice(null);

    try {
      const created = await apiFetch<PracticeEventResponse>(
        "/api/v1/practice-events",
        accessToken,
        {
          method: "POST",
          body: JSON.stringify({
            problem_id: problemId,
            submission_id: submissionId,
            independence_status: independence,
            confidence_score: confidence,
            hints_used_count: hintsUsedCount,
            editorial_viewed: editorialViewed,
            solution_viewed: solutionViewed,
            external_help_used: externalHelpUsed,
            can_explain_approach: canExplainApproach,
            can_explain_complexity: canExplainComplexity,
            can_explain_edge_cases: canExplainEdgeCases,
            notes: notes.trim() || null,
          }),
        },
      );
      setSavedNotice("Reflection saved to your learning history.");
      onSaved?.(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save reflection.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6" aria-labelledby="reflection-heading">
      <div>
        <h2 id="reflection-heading" className="text-base font-semibold text-[var(--text)]">
          Practice reflection
        </h2>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Separate problem outcome from how independently you solved and explained it.
        </p>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-[var(--text)]">Assistance used</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {INDEPENDENCE_OPTIONS.map((opt) => (
            <label
              key={opt.value}
              className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
            >
              <input
                type="radio"
                name="independence_status"
                value={opt.value}
                checked={independence === opt.value}
                onChange={() => setIndependence(opt.value)}
              />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-[var(--text)]">
          Confidence rubric (1 to 5)
        </legend>
        <div className="space-y-2">
          {[1, 2, 3, 4, 5].map((score) => {
            const rubric = CONFIDENCE_RUBRIC[score];
            return (
              <label
                key={score}
                className="flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm"
              >
                <input
                  type="radio"
                  name="confidence_score"
                  value={score}
                  checked={confidence === score}
                  onChange={() => setConfidence(score)}
                  className="mt-1"
                />
                <span>
                  <span className="font-mono font-medium text-[var(--text)]">
                    {rubric.label}
                  </span>
                  <span className="block text-xs text-[var(--text-muted)]">{rubric.meaning}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="hints-used" className="block text-sm font-medium text-[var(--text)]">
            Hints used count
          </label>
          <input
            id="hints-used"
            name="hints_used_count"
            type="number"
            min={0}
            max={50}
            value={hintsUsedCount}
            onChange={(e) => setHintsUsedCount(Math.max(0, Number(e.target.value) || 0))}
            className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--text)]"
          />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-[var(--text)]">Reference flags</legend>
          <div className="space-y-1.5 text-sm text-[var(--text)]">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={editorialViewed}
                onChange={(e) => setEditorialViewed(e.target.checked)}
              />
              <span>Editorial viewed</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={solutionViewed}
                onChange={(e) => setSolutionViewed(e.target.checked)}
              />
              <span>Solution viewed</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={externalHelpUsed}
                onChange={(e) => setExternalHelpUsed(e.target.checked)}
              />
              <span>External help used</span>
            </label>
          </div>
        </fieldset>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-[var(--text)]">
          Can you explain without looking at code?
        </legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-sm text-[var(--text)]">
          <label className="flex min-h-[44px] items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2">
            <input
              type="checkbox"
              checked={canExplainApproach}
              onChange={(e) => setCanExplainApproach(e.target.checked)}
            />
            <span>Approach &amp; invariant</span>
          </label>
          <label className="flex min-h-[44px] items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2">
            <input
              type="checkbox"
              checked={canExplainComplexity}
              onChange={(e) => setCanExplainComplexity(e.target.checked)}
            />
            <span>Time &amp; space complexity</span>
          </label>
          <label className="flex min-h-[44px] items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2">
            <input
              type="checkbox"
              checked={canExplainEdgeCases}
              onChange={(e) => setCanExplainEdgeCases(e.target.checked)}
            />
            <span>Edge cases</span>
          </label>
        </div>
      </fieldset>

      <div className="space-y-1.5">
        <label htmlFor="reflection-notes" className="block text-sm font-medium text-[var(--text)]">
          Short takeaway (optional)
        </label>
        <textarea
          id="reflection-notes"
          name="notes"
          rows={3}
          maxLength={2000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="What caused hesitation or what invariant unlocked the solution?"
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
        />
      </div>

      {error ? (
        <p role="alert" className="text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      {savedNotice ? (
        <p role="status" className="text-sm font-medium text-[var(--ok)]">
          {savedNotice}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-[var(--accent-fg)] transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
      >
        {submitting ? "Saving..." : "Save reflection"}
      </button>
    </form>
  );
}
