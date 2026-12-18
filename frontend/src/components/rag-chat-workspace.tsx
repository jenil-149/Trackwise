"use client";

import {
  ArrowCounterClockwise,
  Brain,
  ChatCircleDots,
  PaperPlaneRight,
  WarningCircle,
} from "@phosphor-icons/react";
import { useId, useState } from "react";
import { EmptyState, SkeletonRows } from "@/components/ui/primitives";
import { ApiError, apiFetch } from "@/lib/api";
import type {
  ConceptSummary,
  MentorAskHistoryTurn,
  MentorAskResponse,
  MentorEvidenceItem,
  MentorEvidenceSourceType,
  ProblemSummary,
} from "@/types/api";

interface RagChatMessage {
  id: string;
  role: "user" | "mentor";
  text: string;
  keyPoints?: string[];
  evidence?: MentorEvidenceItem[];
  uncertainties?: string[];
  followUpQuestion?: string;
  modelVersion?: string;
  latencyMs?: number;
  sparseOnly?: boolean;
  degradedFallback?: boolean;
}

const SOURCE_LABELS: Record<MentorEvidenceSourceType, string> = {
  knowledge_chunk: "Curated / Note",
  submission_analysis: "AST Analysis",
  mistake_pattern: "Mistake Pattern",
  concept_mastery: "Concept Mastery",
};

const STARTER_PROMPTS = [
  "Why do my recurring mistakes happen and how can I spot them early?",
  "Which weak concept should I focus on next based on my stored evidence?",
  "What boundary and invariant checks prevent wrong answers in arrays & hashing?",
];

export function RagChatWorkspace({
  accessToken,
  concepts,
  problems,
}: {
  accessToken: string;
  concepts: ConceptSummary[];
  problems: ProblemSummary[];
}) {
  const conceptSelectId = useId();
  const problemSelectId = useId();
  const inputId = useId();

  const [selectedConcept, setSelectedConcept] = useState("");
  const [selectedProblem, setSelectedProblem] = useState("");
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<RagChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submitQuestion(rawText: string) {
    const trimmed = rawText.trim();
    if (trimmed.length < 3 || loading) {
      return;
    }

    setError(null);
    setLoading(true);
    const userMsg: RagChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      text: trimmed,
    };
    const nextHistory: MentorAskHistoryTurn[] = messages.slice(-4).map((m) => ({
      role: m.role,
      text: m.text.slice(0, 500),
    }));

    setMessages((prev) => [...prev, userMsg]);
    setQuestion("");

    try {
      const response = await apiFetch<MentorAskResponse>("/api/v1/mentor/ask", accessToken, {
        method: "POST",
        body: JSON.stringify({
          question: trimmed,
          concept_key: selectedConcept || null,
          problem_id: selectedProblem || null,
          history: nextHistory,
        }),
      });

      const mentorMsg: RagChatMessage = {
        id: `mentor-${Date.now()}`,
        role: "mentor",
        text: response.answer,
        keyPoints: response.key_points,
        evidence: response.evidence,
        uncertainties: response.uncertainties,
        followUpQuestion: response.follow_up_question,
        modelVersion: response.model_version,
        latencyMs: response.latency_ms,
        sparseOnly: response.guardrail_flags.sparse_only_retrieval,
        degradedFallback: response.guardrail_flags.degraded_fallback,
      };
      setMessages((prev) => [...prev, mentorMsg]);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setError("Rate limit or daily Mentor quota reached. Please wait briefly before retrying.");
        } else if (err.status === 503) {
          setError("AI Mentor is unavailable and no matching evidence was found for this question.");
        } else {
          setError(err.message);
        }
      } else {
        setError(err instanceof Error ? err.message : "Failed to reach RAG Mentor.");
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-[var(--space-4)]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="space-y-1">
            <label
              htmlFor={conceptSelectId}
              className="block text-[length:var(--text-xs)] font-medium text-[var(--text-muted)]"
            >
              Concept scope
            </label>
            <select
              id={conceptSelectId}
              value={selectedConcept}
              onChange={(e) => setSelectedConcept(e.target.value)}
              className="min-h-[var(--control-sm)] rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[length:var(--text-sm)] text-[var(--text)]"
            >
              <option value="">All concepts</option>
              {concepts.map((concept) => (
                <option key={concept.id} value={concept.key}>
                  {concept.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor={problemSelectId}
              className="block text-[length:var(--text-xs)] font-medium text-[var(--text-muted)]"
            >
              Problem scope
            </label>
            <select
              id={problemSelectId}
              value={selectedProblem}
              onChange={(e) => setSelectedProblem(e.target.value)}
              className="min-h-[var(--control-sm)] max-w-[260px] rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[length:var(--text-sm)] text-[var(--text)]"
            >
              <option value="">All tracked problems</option>
              {problems.map((problem) => (
                <option key={problem.id} value={problem.id}>
                  {problem.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {messages.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setError(null);
            }}
            className="inline-flex min-h-[var(--control-sm)] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] px-3 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
          >
            <ArrowCounterClockwise size={14} aria-hidden="true" />
            <span>Clear chat</span>
          </button>
        ) : null}
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-[var(--space-3)] text-[length:var(--text-sm)] text-[var(--danger)]"
        >
          <WarningCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      <div
        role="log"
        aria-live="polite"
        aria-label="RAG Mentor conversation"
        className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-[var(--space-4)]"
      >
        {messages.length === 0 ? (
          <div className="space-y-4">
            <EmptyState
              icon={<ChatCircleDots size={24} aria-hidden="true" />}
              title="Ask across your recurring mistakes, concept mastery, and curated DSA notes."
            />
            <div className="flex flex-wrap gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void submitQuestion(prompt)}
                  className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1.5 text-left text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text)]"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ul className="space-y-3">
            {messages.map((msg) => (
              <li
                key={msg.id}
                className={
                  msg.role === "user"
                    ? "ml-auto max-w-2xl rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-4 py-3 text-[length:var(--text-sm)] text-[var(--text)]"
                    : "space-y-2.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] p-4 text-[length:var(--text-sm)]"
                }
              >
                {msg.role === "user" ? (
                  <p className="font-medium text-[var(--text)]">{msg.text}</p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--accent)]">
                        <Brain size={15} aria-hidden="true" />
                        RAG Mentor
                      </span>
                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        {msg.sparseOnly ? <span>Keyword fallback</span> : null}
                        {msg.degradedFallback ? <span>Deterministic fallback</span> : null}
                        {msg.modelVersion ? <span>{msg.modelVersion}</span> : null}
                        {typeof msg.latencyMs === "number" ? <span>{msg.latencyMs} ms</span> : null}
                      </div>
                    </div>

                    <p className="font-medium leading-relaxed text-[var(--text)]">{msg.text}</p>

                    {msg.keyPoints && msg.keyPoints.length > 0 ? (
                      <ul className="list-disc space-y-1 pl-5 leading-relaxed text-[var(--text-secondary)]">
                        {msg.keyPoints.map((point, idx) => (
                          <li key={`${msg.id}-kp-${idx}`}>{point}</li>
                        ))}
                      </ul>
                    ) : null}

                    {msg.followUpQuestion ? (
                      <button
                        type="button"
                        onClick={() => void submitQuestion(msg.followUpQuestion ?? "")}
                        className="block w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left text-[length:var(--text-xs)] text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
                      >
                        <span className="font-mono uppercase tracking-wider text-[var(--text-muted)]">
                          Follow up:{" "}
                        </span>
                        {msg.followUpQuestion}
                      </button>
                    ) : null}

                    {msg.evidence && msg.evidence.length > 0 ? (
                      <details className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                        <summary className="cursor-pointer font-mono text-[length:var(--text-xs)] font-semibold uppercase tracking-wider text-[var(--ok)]">
                          Observed &amp; cited evidence ({msg.evidence.length})
                        </summary>
                        <ul className="mt-2 space-y-1.5">
                          {msg.evidence.map((ev) => (
                            <li
                              key={`${ev.source_type}-${ev.source_id}`}
                              className="rounded border border-[var(--border)] bg-[var(--bg)] p-2 text-[length:var(--text-xs)]"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono uppercase text-[var(--accent)]">
                                  {SOURCE_LABELS[ev.source_type]}
                                </span>
                                <span className="font-medium text-[var(--text)]">{ev.label}</span>
                              </div>
                              <p className="mt-1 text-[var(--text-muted)]">{ev.excerpt}</p>
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}

                    {msg.uncertainties && msg.uncertainties.length > 0 ? (
                      <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
                        Note: {msg.uncertainties[0]}
                      </p>
                    ) : null}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}

        {loading ? (
          <div className="pt-2">
            <SkeletonRows rows={2} />
          </div>
        ) : null}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
      >
        <div className="flex-1">
          <label htmlFor={inputId} className="sr-only">
            Ask a question grounded in your Trackwise data
          </label>
          <input
            id={inputId}
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about recurring mistakes, weak concepts, or pattern tradeoffs..."
            minLength={3}
            maxLength={1000}
            className="min-h-[var(--control-md)] w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-3 text-[length:var(--text-sm)] text-[var(--text)] placeholder:text-[var(--text-muted)]"
          />
        </div>
        <button
          type="submit"
          disabled={loading || question.trim().length < 3}
          className="inline-flex min-h-[var(--control-md)] shrink-0 items-center justify-center gap-2 rounded-[var(--radius-sm)] bg-[var(--accent)] px-4 text-[length:var(--text-sm)] font-semibold text-[var(--accent-ink)] disabled:opacity-50"
        >
          <PaperPlaneRight size={16} aria-hidden="true" />
          <span>{loading ? "Thinking..." : "Ask Mentor"}</span>
        </button>
      </form>
    </div>
  );
}
