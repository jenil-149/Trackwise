"use client";

import {
  ArrowCounterClockwise,
  ArrowRight,
  Brain,
  CheckCircle,
  Code,
  LockKey,
  ShieldCheck,
  Sparkle,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { EmptyState, SkeletonRows } from "@/components/ui/primitives";
import { ApiError, apiFetch } from "@/lib/api";
import type {
  KnowledgeChunkResponse,
  MentorEvidenceItem,
  MentorEvidenceSourceType,
  MentorGuardrailFlags,
  MentorMessageResponse,
  MentorSessionDetailResponse,
  MentorSessionListResponse,
  MentorSessionResponse,
  MentorTurnResponse,
} from "@/types/api";

type MentorMode = "hint" | "review";

function renderHintContent(hint: string) {
  const lines = hint
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const bulletLines = lines.filter((line) => /^[-*•]\s+/.test(line));
  if (bulletLines.length > 0 && bulletLines.length === lines.length) {
    return (
      <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--text)]">
        {bulletLines.map((line, idx) => (
          <li key={`${idx}-${line.slice(0, 24)}`}>{line.replace(/^[-*•]\s+/, "")}</li>
        ))}
      </ul>
    );
  }
  return <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--text)]">{hint}</p>;
}

interface TimelineEntry {
  id: string;
  role: "user" | "mentor";
  hintLevel: number;
  questionPreview?: string | null;
  summary?: string;
  hint?: string;
  evidence?: MentorEvidenceItem[];
  uncertainties?: string[];
  nextStepQuestion?: string;
  solutionRevealed?: boolean;
  guardrailFlags?: Partial<MentorGuardrailFlags>;
  modelVersion?: string | null;
  latencyMs?: number | null;
}

const HINT_LEVEL_LABELS: Record<number, string> = {
  1: "Concept direction",
  2: "Problem decomposition",
  3: "Algorithm strategy",
  4: "Structural walkthrough",
  5: "Concrete guidance",
};

const SOURCE_TYPE_LABELS: Record<MentorEvidenceSourceType, string> = {
  knowledge_chunk: "Stored note",
  submission_analysis: "AST observation",
  mistake_pattern: "Observed mistake",
  concept_mastery: "Concept mastery",
};

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0")}`;
}

function hydrateTimeline(
  messages: MentorMessageResponse[],
  citations: KnowledgeChunkResponse[],
): TimelineEntry[] {
  const citationMap = new Map<string, KnowledgeChunkResponse>(citations.map((c) => [c.id, c]));

  return messages.map((msg) => {
    if (msg.role === "user") {
      return {
        id: msg.id,
        role: "user",
        hintLevel: msg.hint_level ?? 1,
        questionPreview: msg.question_preview,
      };
    }

    const payload = msg.response_payload ?? {};
    let evidence: MentorEvidenceItem[] = Array.isArray(payload.evidence) ? payload.evidence : [];
    if (evidence.length === 0 && msg.cited_chunk_ids.length > 0) {
      evidence = msg.cited_chunk_ids
        .map((cid) => citationMap.get(cid))
        .filter((chunk): chunk is KnowledgeChunkResponse => Boolean(chunk))
        .map((chunk) => ({
          source_type: "knowledge_chunk" as const,
          source_id: chunk.id,
          label: chunk.title ?? chunk.category,
          excerpt: chunk.content.slice(0, 320),
        }));
    }

    return {
      id: msg.id,
      role: "mentor",
      hintLevel: msg.hint_level ?? 1,
      summary: payload.summary,
      hint: payload.hint,
      evidence,
      uncertainties: Array.isArray(payload.uncertainties) ? payload.uncertainties : [],
      nextStepQuestion: payload.next_step_question,
      solutionRevealed: Boolean(payload.solution_revealed),
      guardrailFlags: payload.guardrail_flags,
      modelVersion: msg.model_version,
      latencyMs: msg.latency_ms,
    };
  });
}

function turnToTimelineEntries(
  turn: MentorTurnResponse,
  questionText: string | null,
): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  if (questionText && questionText.trim()) {
    entries.push({
      id: `${turn.message_id}-user`,
      role: "user",
      hintLevel: turn.hint_level,
      questionPreview: questionText.trim(),
    });
  }
  entries.push({
    id: turn.message_id,
    role: "mentor",
    hintLevel: turn.hint_level,
    summary: turn.summary,
    hint: turn.hint,
    evidence: turn.evidence,
    uncertainties: turn.uncertainties,
    nextStepQuestion: turn.next_step_question,
    solutionRevealed: turn.solution_revealed,
    guardrailFlags: turn.guardrail_flags,
    modelVersion: turn.model_version,
    latencyMs: turn.latency_ms,
  });
  return entries;
}

function formatMentorError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) {
      return err.message || "AI Mentor rate limit or daily quota reached. Try again later.";
    }
    if (err.status === 503) {
      return (
        err.message ||
        "AI Mentor is unavailable right now and no matching curated knowledge was found."
      );
    }
    if (err.status === 409) {
      return err.message || "Mentor session changed or closed. Reload session to continue.";
    }
    return err.message;
  }
  return err instanceof Error ? err.message : "Mentor request failed. Please try again.";
}

export function MentorDrawer({
  accessToken,
  problemId,
  problemTitle,
  submissionId = null,
  initialSourceCode = "",
  initialLanguage = "cpp",
  triggerLabel = "Open AI Mentor",
  triggerVariant = "secondary",
}: {
  accessToken: string;
  problemId: string;
  problemTitle?: string;
  submissionId?: string | null;
  initialSourceCode?: string;
  initialLanguage?: string;
  triggerLabel?: string;
  triggerVariant?: "primary" | "secondary";
}) {
  const titleId = useId();
  const questionId = useId();
  const codeId = useId();
  const langId = useId();
  const consentId = useId();
  const privacyNoticeId = useId();

  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const pointerStartedOutsideRef = useRef(false);

  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<MentorMode>("hint");
  const [loadingSession, setLoadingSession] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const [activeSession, setActiveSession] = useState<MentorSessionResponse | null>(null);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [question, setQuestion] = useState("");
  const [reviewCode, setReviewCode] = useState(initialSourceCode);
  const [reviewLang, setReviewLang] = useState(initialLanguage || "cpp");
  const [consentChecked, setConsentChecked] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [conflictState, setConflictState] = useState(false);

  useEffect(() => {
    setReviewCode((prev) => (prev.trim() === "" ? initialSourceCode : prev));
  }, [initialSourceCode]);

  useEffect(() => {
    if (initialLanguage) {
      setReviewLang(initialLanguage);
    }
  }, [initialLanguage]);

  const loadActiveSession = useCallback(async () => {
    setLoadingSession(true);
    setError(null);
    setConflictState(false);
    try {
      const list = await apiFetch<MentorSessionListResponse>(
        `/api/v1/mentor/sessions?problem_id=${encodeURIComponent(problemId)}&status=active&limit=1`,
        accessToken,
        { cache: "no-store" },
      );
      if (list.items.length === 0) {
        setActiveSession(null);
        setTimeline([]);
        return;
      }
      const detail = await apiFetch<MentorSessionDetailResponse>(
        `/api/v1/mentor/sessions/${list.items[0].id}`,
        accessToken,
        { cache: "no-store" },
      );
      setActiveSession(detail.session);
      setTimeline(hydrateTimeline(detail.messages, detail.citations));
    } catch (err) {
      setError(formatMentorError(err));
    } finally {
      setLoadingSession(false);
    }
  }, [accessToken, problemId]);

  const closeDrawer = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog) {
      if (typeof dialog.close === "function" && dialog.open) {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
    setIsOpen(false);
    requestAnimationFrame(() => {
      triggerRef.current?.focus();
    });
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !isOpen) return;

    if (typeof dialog.showModal === "function") {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      dialog.setAttribute("open", "");
    }
    closeBtnRef.current?.focus();
    void loadActiveSession();
  }, [isOpen, loadActiveSession]);

  function handleOpenDrawer() {
    if (initialSourceCode.trim()) {
      setReviewCode(initialSourceCode);
    }
    setIsOpen(true);
  }

  function handleDialogKeyDown(event: React.KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeDrawer();
    }
  }

  function isOutsideDialogBounds(
    event: React.PointerEvent<HTMLDialogElement>,
    dialog: HTMLDialogElement,
  ): boolean {
    const rect = dialog.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  function handleDialogPointerDown(event: React.PointerEvent<HTMLDialogElement>) {
    const dialog = dialogRef.current;
    if (!dialog) return;
    pointerStartedOutsideRef.current =
      event.target === dialog && isOutsideDialogBounds(event, dialog);
  }

  function handleDialogPointerUp(event: React.PointerEvent<HTMLDialogElement>) {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (
      pointerStartedOutsideRef.current &&
      event.target === dialog &&
      isOutsideDialogBounds(event, dialog)
    ) {
      closeDrawer();
    }
    pointerStartedOutsideRef.current = false;
  }

  const mentorTurnCount = timeline.filter((entry) => entry.role === "mentor").length;
  const currentLevel = activeSession?.current_hint_level ?? 1;
  const hasMentorTurn = mentorTurnCount > 0;
  const nextAdvanceLevel = !hasMentorTurn ? 1 : Math.min(currentLevel + 1, 5);
  const isClosedSession = Boolean(activeSession && activeSession.status !== "active");

  async function submitMentorAction({
    advanceLevel,
    startNewSession = false,
  }: {
    advanceLevel: boolean;
    startNewSession?: boolean;
  }) {
    setSubmitting(true);
    setError(null);
    setStatusNotice(null);
    setConflictState(false);

    const trimmedQuestion = question.trim();
    const idempotencyKey = generateIdempotencyKey();

    try {
      let result: MentorTurnResponse;
      if (mode === "review" && !startNewSession) {
        if (!reviewCode.trim()) {
          setError("Paste source code before requesting transient Mentor review.");
          return;
        }
        if (!consentChecked) {
          setError("Confirm external transmission consent before submitting code for review.");
          return;
        }
        result = await apiFetch<MentorTurnResponse>("/api/v1/mentor/review", accessToken, {
          method: "POST",
          body: JSON.stringify({
            problem_id: problemId,
            submission_id: submissionId,
            session_id: activeSession?.id ?? null,
            source_code: reviewCode,
            language: reviewLang,
            question: trimmedQuestion || null,
            consent_confirmed: true,
            advance_level: advanceLevel,
            start_new_session: false,
            idempotency_key: idempotencyKey,
          }),
        });
      } else {
        result = await apiFetch<MentorTurnResponse>("/api/v1/mentor/hint", accessToken, {
          method: "POST",
          body: JSON.stringify({
            problem_id: problemId,
            submission_id: submissionId,
            session_id: startNewSession ? null : (activeSession?.id ?? null),
            question: trimmedQuestion || null,
            advance_level: advanceLevel,
            start_new_session: startNewSession,
            idempotency_key: idempotencyKey,
          }),
        });
      }

      const nextSession: MentorSessionResponse = {
        id: result.session_id,
        user_id: activeSession?.user_id ?? "",
        problem_id: result.problem_id,
        submission_id: result.submission_id,
        current_hint_level: result.hint_level,
        status: "active",
        created_at: activeSession?.created_at ?? new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      setActiveSession(nextSession);

      const newEntries = turnToTimelineEntries(
        result,
        trimmedQuestion || (mode === "review" && !startNewSession ? "Transient code review requested" : null),
      );

      setTimeline((prev) => {
        if (startNewSession) {
          return newEntries;
        }
        const existingIds = new Set(prev.map((item) => item.id));
        const filtered = newEntries.filter((entry) => !existingIds.has(entry.id));
        return [...prev, ...filtered];
      });
      setQuestion("");
      if (result.guardrail_flags.degraded_fallback) {
        setStatusNotice("Served deterministic guidance from stored evidence.");
      } else if (result.idempotent_replay) {
        setStatusNotice("Loaded matching turn response.");
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictState(true);
      }
      setError(formatMentorError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateSessionStatus(nextStatus: "completed" | "abandoned") {
    if (!activeSession) return;
    setUpdatingStatus(true);
    setError(null);
    setStatusNotice(null);
    try {
      const updated = await apiFetch<MentorSessionResponse>(
        `/api/v1/mentor/sessions/${activeSession.id}`,
        accessToken,
        {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      setActiveSession(updated);
      setStatusNotice(
        nextStatus === "completed"
          ? "Session marked completed. Start a new session whenever you revisit this problem."
          : "Session abandoned. Start a new session to reset at Level 1.",
      );
    } catch (err) {
      setError(formatMentorError(err));
    } finally {
      setUpdatingStatus(false);
    }
  }

  const triggerClass =
    triggerVariant === "primary"
      ? "inline-flex min-h-[40px] items-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] transition hover:opacity-90"
      : "inline-flex min-h-[40px] items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--text)] transition hover:bg-[var(--surface-muted)]";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleOpenDrawer}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className={triggerClass}
      >
        <Brain size={15} weight="bold" className={triggerVariant === "primary" ? "" : "text-[var(--accent)]"} aria-hidden="true" />
        <span>{triggerLabel}</span>
      </button>

      <dialog
        ref={dialogRef}
        closedby="any"
        aria-labelledby={titleId}
        onCancel={(e) => {
          e.preventDefault();
          closeDrawer();
        }}
        onClose={() => {
          if (isOpen) {
            setIsOpen(false);
            triggerRef.current?.focus();
          }
        }}
        onKeyDown={handleDialogKeyDown}
        onPointerDown={handleDialogPointerDown}
        onPointerUp={handleDialogPointerUp}
        className={
          isOpen
            ? "fixed inset-y-0 right-0 left-auto m-0 flex h-[100dvh] max-h-[100dvh] w-full max-w-xl flex-col border-l border-[var(--border)] bg-[var(--surface)] p-0 text-[var(--text)] shadow-none"
            : "hidden"
        }
      >
        {/* Drawer Header */}
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-4 py-4 sm:px-5">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkle size={16} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
              <h2 id={titleId} className="truncate text-base font-semibold tracking-tight">
                AI Mentor{problemTitle ? ` · ${problemTitle}` : ""}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
              <span className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[var(--text)]">
                Level {currentLevel} / 5
              </span>
              <span>{HINT_LEVEL_LABELS[currentLevel] ?? "Progressive hint"}</span>
              <span className="font-mono text-[11px]">· Server-gated</span>
            </div>
            {/* 5-step visual bar */}
            <div
              className="grid grid-cols-5 gap-1 pt-1"
              aria-label={`Hint progression level ${currentLevel} of 5`}
            >
              {[1, 2, 3, 4, 5].map((lvl) => (
                <div
                  key={lvl}
                  className={`h-1.5 rounded-full transition-colors ${
                    lvl <= currentLevel ? "bg-[var(--accent)]" : "bg-[var(--border)]"
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {activeSession ? (
              <>
                <button
                  type="button"
                  disabled={submitting || updatingStatus}
                  onClick={() => submitMentorAction({ advanceLevel: true, startNewSession: true })}
                  title="Start a new Level 1 session"
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-50"
                >
                  <ArrowCounterClockwise size={13} aria-hidden="true" />
                  <span>New</span>
                </button>
                {activeSession.status === "active" ? (
                  <>
                    <button
                      type="button"
                      disabled={submitting || updatingStatus}
                      onClick={() => handleUpdateSessionStatus("completed")}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--ok-border)] bg-[var(--ok-soft)] px-2.5 py-1 text-xs font-medium text-[var(--ok)] disabled:opacity-50"
                    >
                      <CheckCircle size={13} weight="bold" aria-hidden="true" />
                      <span>Complete</span>
                    </button>
                    <button
                      type="button"
                      disabled={submitting || updatingStatus}
                      onClick={() => handleUpdateSessionStatus("abandoned")}
                      className="inline-flex min-h-[34px] items-center rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--danger)] disabled:opacity-50"
                    >
                      Abandon
                    </button>
                  </>
                ) : null}
              </>
            ) : null}

            <button
              ref={closeBtnRef}
              type="button"
              onClick={closeDrawer}
              aria-label="Close AI Mentor"
              className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Scrollable Conversation Body */}
        <div
          aria-live="polite"
          className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5"
        >
          {loadingSession ? (
            <div className="space-y-3" aria-label="Loading mentor session">
              <SkeletonRows rows={3} />
            </div>
          ) : timeline.length === 0 ? (
            <EmptyState
              icon={<Brain size={24} aria-hidden="true" />}
              title="Request Level 1 conceptual direction when you need a nudge."
              action={
                <p className="max-w-sm text-xs text-[var(--text-muted)]">
                  Hints advance step by step on the server from Level 1 to Level 5. Observed
                  evidence and uncertainties are always shown separately.
                </p>
              }
            />
          ) : (
            <div className="space-y-4">
              {timeline.map((entry) =>
                entry.role === "user" ? (
                  <div
                    key={entry.id}
                    className="ml-6 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-xs"
                  >
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      You · Level {entry.hintLevel}
                    </p>
                    <p className="mt-1 text-[var(--text)]">{entry.questionPreview}</p>
                  </div>
                ) : (
                  <article
                    key={entry.id}
                    className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded border border-[var(--accent)] bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--accent)]">
                          Level {entry.hintLevel}/5
                        </span>
                        <span className="font-mono text-[11px] text-[var(--text-muted)]">
                          {entry.modelVersion ?? "mentor"}
                        </span>
                        {entry.latencyMs !== null && entry.latencyMs !== undefined ? (
                          <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                            {entry.latencyMs}ms
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {entry.guardrailFlags?.degraded_fallback ? (
                          <span className="rounded border border-[var(--warn-border)] bg-[var(--warn-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--warn)]">
                            Curated fallback
                          </span>
                        ) : null}
                        {entry.guardrailFlags?.sparse_only_retrieval ? (
                          <span className="rounded border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                            Keyword fallback
                          </span>
                        ) : null}
                        {entry.guardrailFlags?.leakage_blocked_and_rewritten ? (
                          <span className="rounded border border-[var(--accent)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] text-[var(--accent)]">
                            Spoiler guarded
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {entry.summary ? (
                      <p className="font-medium text-[var(--text)]">{entry.summary}</p>
                    ) : null}

                    {entry.hint ? renderHintContent(entry.hint) : null}

                    {entry.nextStepQuestion ? (
                      <div className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                        <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                          Next check
                        </span>
                        <p className="mt-0.5 text-[var(--text)]">{entry.nextStepQuestion}</p>
                      </div>
                    ) : null}

                    {entry.evidence && entry.evidence.length > 0 ? (
                      <div className="space-y-1.5">
                        <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ok)]">
                          Observed &amp; cited evidence ({entry.evidence.length})
                        </h3>
                        <ul className="space-y-1.5">
                          {entry.evidence.map((ev) => (
                            <li
                              key={`${ev.source_type}-${ev.source_id}`}
                              className="rounded-md border border-[var(--border)] bg-[var(--surface)] p-2.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <span className="font-medium text-[var(--text)]">{ev.label}</span>
                                <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                                  {SOURCE_TYPE_LABELS[ev.source_type] ?? ev.source_type}
                                </span>
                              </div>
                              <p className="mt-1 text-[var(--text-muted)]">{ev.excerpt}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {entry.uncertainties && entry.uncertainties.length > 0 ? (
                      <div className="space-y-1 rounded-md border border-[var(--warn-border)] bg-[var(--warn-soft)] p-2.5 text-[var(--warn)]">
                        <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider">
                          <WarningCircle size={13} weight="bold" aria-hidden="true" />
                          <span>Uncertainties &amp; limits</span>
                        </div>
                        <ul className="list-disc space-y-0.5 pl-4 text-xs">
                          {entry.uncertainties.map((unc, idx) => (
                            <li key={idx}>{unc}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </article>
                ),
              )}
            </div>
          )}
        </div>

        {/* Bottom Composer */}
        <footer className="space-y-3 border-t border-[var(--border)] bg-[var(--bg)] px-4 py-3.5 sm:px-5">
          {error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
            >
              <span>{error}</span>
              {conflictState ? (
                <button
                  type="button"
                  onClick={() => void loadActiveSession()}
                  className="rounded border border-[var(--danger-border)] bg-[var(--surface)] px-2 py-0.5 font-medium text-[var(--text)]"
                >
                  Reload session
                </button>
              ) : null}
            </div>
          ) : null}

          {statusNotice && !error ? (
            <p role="status" className="text-xs font-medium text-[var(--ok)]">
              {statusNotice}
            </p>
          ) : null}

          {/* Mode Toggle */}
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Mentor mode">
            <button
              type="button"
              aria-pressed={mode === "hint"}
              onClick={() => {
                setMode("hint");
                setError(null);
              }}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                mode === "hint"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]"
              }`}
            >
              <Sparkle size={13} aria-hidden="true" />
              <span>Progressive hint</span>
            </button>
            <button
              type="button"
              aria-pressed={mode === "review"}
              onClick={() => {
                setMode("review");
                setError(null);
              }}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                mode === "review"
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]"
              }`}
            >
              <Code size={13} aria-hidden="true" />
              <span>Transient code review</span>
            </button>
          </div>

          {mode === "review" ? (
            <div className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
              <div
                id={privacyNoticeId}
                className="flex items-start gap-2 rounded-md border border-[var(--ok-border)] bg-[var(--ok-soft)] p-2 text-[11px] text-[var(--text)]"
              >
                <ShieldCheck
                  size={15}
                  weight="bold"
                  className="mt-0.5 shrink-0 text-[var(--ok)]"
                  aria-hidden="true"
                />
                <span>
                  Strict privacy: raw source code is inspected transiently in memory and is never
                  saved in Mentor sessions or message history.
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div>
                  <label htmlFor={langId} className="mb-1 block text-[11px] font-medium">
                    Language
                  </label>
                  <select
                    id={langId}
                    value={reviewLang}
                    onChange={(e) => setReviewLang(e.target.value)}
                    className="min-h-[36px] w-full rounded-md border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 font-mono text-xs text-[var(--text)]"
                  >
                    <option value="cpp">C++</option>
                    <option value="python">Python</option>
                    <option value="java">Java</option>
                    <option value="typescript">TypeScript</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor={codeId} className="mb-1 block text-[11px] font-medium">
                    Code snippet for transient inspection
                  </label>
                  <textarea
                    id={codeId}
                    rows={4}
                    value={reviewCode}
                    onChange={(e) => setReviewCode(e.target.value)}
                    aria-describedby={privacyNoticeId}
                    placeholder="Paste your current attempt here (never stored)..."
                    spellCheck={false}
                    className="w-full rounded-md border border-[var(--border)] bg-[var(--surface-muted)] p-2 font-mono text-xs text-[var(--text)]"
                  />
                </div>
              </div>

              <label htmlFor={consentId} className="flex cursor-pointer items-start gap-2 text-xs">
                <input
                  id={consentId}
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-[var(--border)] accent-[var(--accent)]"
                />
                <span className="inline-flex items-center gap-1 text-[var(--text)]">
                  <LockKey size={13} className="text-[var(--accent)]" aria-hidden="true" />
                  I consent to transient external review without saving my source code.
                </span>
              </label>
            </div>
          ) : null}

          <div>
            <label htmlFor={questionId} className="mb-1 block text-xs font-medium">
              Question or focus (optional)
            </label>
            <textarea
              id={questionId}
              rows={2}
              maxLength={1000}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="What invariant, edge case, or mistake are you stuck on?"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isClosedSession ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => submitMentorAction({ advanceLevel: true, startNewSession: true })}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-fg)] transition hover:opacity-90 disabled:opacity-50"
              >
                <ArrowCounterClockwise size={14} aria-hidden="true" />
                <span>Start new session (Level 1)</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={
                    submitting ||
                    loadingSession ||
                    (mode === "review" && (!reviewCode.trim() || !consentChecked))
                  }
                  onClick={() => submitMentorAction({ advanceLevel: true })}
                  className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-fg)] transition hover:opacity-90 disabled:opacity-50"
                >
                  <span>
                    {submitting
                      ? "Thinking..."
                      : mode === "review"
                        ? !hasMentorTurn
                          ? "Review code (Level 1)"
                          : `Review & hint (Level ${nextAdvanceLevel})`
                        : !hasMentorTurn
                          ? "Request Level 1 hint"
                          : currentLevel >= 5
                            ? "Continue at Level 5"
                            : `Request next hint (Level ${nextAdvanceLevel})`}
                  </span>
                  <ArrowRight size={14} aria-hidden="true" />
                </button>

                {hasMentorTurn ? (
                  <button
                    type="button"
                    disabled={
                      submitting ||
                      loadingSession ||
                      (mode === "review" && (!reviewCode.trim() || !consentChecked))
                    }
                    onClick={() => submitMentorAction({ advanceLevel: false })}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
                  >
                    Clarify Level {currentLevel}
                  </button>
                ) : null}
              </>
            )}
          </div>
        </footer>
      </dialog>
    </>
  );
}
