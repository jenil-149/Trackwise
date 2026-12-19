"use client";

import {
  ArrowClockwise,
  Brain,
  Check,
  Copy,
  PaperPlaneRight,
  PencilSimple,
  Plus,
  SlidersHorizontal,
  Stop,
  Trash,
  WarningCircle,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { SkeletonRows } from "@/components/ui/primitives";
import { ApiError } from "@/lib/api";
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
  degradedFallback?: boolean;
}

interface StoredConversation {
  id: string;
  title: string;
  updatedAt: string;
  messages: RagChatMessage[];
}

const STORAGE_KEY = "trackwise:mentor-chat:conversations:v2";

const SOURCE_META: Record<
  MentorEvidenceSourceType,
  {
    label: string;
    group: "Observed history" | "General DSA guidance";
    href?: (ev: MentorEvidenceItem) => string;
  }
> = {
  knowledge_chunk: { label: "Knowledge note", group: "General DSA guidance" },
  submission_analysis: {
    label: "Submission check",
    group: "Observed history",
    href: (ev) => `/submissions/${ev.source_id}`,
  },
  mistake_pattern: {
    label: "Recurring mistake",
    group: "Observed history",
    href: () => "/mistakes",
  },
  concept_mastery: {
    label: "Concept mastery",
    group: "Observed history",
    href: () => "/dashboard",
  },
};

const SUGGESTED_PROMPTS = [
  "Analyze my recurring mistakes.",
  "Which concept should I improve next?",
  "Help me understand my latest submission.",
  "How can I improve my interview readiness?",
];

function resolveBackendBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000").replace(/\/$/, "");
}

function createEmptyConversation(): StoredConversation {
  return {
    id: `conv-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    title: "New conversation",
    updatedAt: new Date().toISOString(),
    messages: [],
  };
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--accent)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    return <span key={idx}>{part}</span>;
  });
}

function ChatMarkdownBlock({
  text,
  copiedCodeKey,
  onCopyCode,
}: {
  text: string;
  copiedCodeKey: string | null;
  onCopyCode: (key: string, code: string) => void;
}) {
  const segments = text.split(/(```[\w+-]*\n[\s\S]*?```)/g);
  return (
    <div className="space-y-2.5 leading-relaxed text-[var(--text)]">
      {segments.map((seg, idx) => {
        if (seg.startsWith("```") && seg.endsWith("```")) {
          const inner = seg.slice(3, -3);
          const nlIdx = inner.indexOf("\n");
          const lang = nlIdx >= 0 ? inner.slice(0, nlIdx).trim() : "";
          const code = nlIdx >= 0 ? inner.slice(nlIdx + 1) : inner;
          const blockKey = `code-${idx}-${code.length}`;
          return (
            <div
              key={blockKey}
              className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg)]"
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1 text-[11px] text-[var(--text-muted)]">
                <span className="font-mono">{lang || "code"}</span>
                <button
                  type="button"
                  onClick={() => onCopyCode(blockKey, code)}
                  className="inline-flex items-center gap-1 hover:text-[var(--text)]"
                >
                  {copiedCodeKey === blockKey ? (
                    <>
                      <Check size={12} aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} aria-hidden="true" />
                      <span>Copy code</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-relaxed text-[var(--accent)]/90">
                <code>{code}</code>
              </pre>
            </div>
          );
        }

        const lines = seg.split("\n").filter((l) => l.trim().length > 0);
        return lines.map((line, lIdx) => {
          const trimmed = line.trim();
          if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
            return (
              <p key={`${idx}-${lIdx}`} className="pl-3">
                • {renderInlineMarkdown(trimmed.slice(2))}
              </p>
            );
          }
          return <p key={`${idx}-${lIdx}`}>{renderInlineMarkdown(trimmed)}</p>;
        });
      })}
    </div>
  );
}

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
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);

  const [conversations, setConversations] = useState<StoredConversation[]>(() => [
    createEmptyConversation(),
  ]);
  const [activeId, setActiveId] = useState<string>(() => conversations[0].id);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");

  const [selectedConcept, setSelectedConcept] = useState("");
  const [selectedProblem, setSelectedProblem] = useState("");
  const [question, setQuestion] = useState("");
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedCodeKey, setCopiedCodeKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredConversation[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setConversations(parsed);
          setActiveId(parsed[0].id);
        }
      }
    } catch {
      // Ignore storage errors cleanly.
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations.slice(0, 15)));
    } catch {
      // Ignore quota errors cleanly.
    }
  }, [conversations]);

  const activeConv = conversations.find((c) => c.id === activeId) ?? conversations[0];
  const messages = activeConv?.messages ?? [];

  useEffect(() => {
    streamEndRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [messages.length, loading]);

  function autoResizeInput(el: HTMLTextAreaElement) {
    el.style.height = "auto";
    el.style.height = `${Math.min(180, el.scrollHeight)}px`;
  }

  function updateActiveMessages(
    updater: (prev: RagChatMessage[]) => RagChatMessage[],
    titleSeed?: string,
  ) {
    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== activeConv.id) return conv;
        const nextMessages = updater(conv.messages);
        const nextTitle =
          conv.title === "New conversation" && titleSeed
            ? titleSeed.slice(0, 44)
            : conv.title;
        return {
          ...conv,
          title: nextTitle,
          updatedAt: new Date().toISOString(),
          messages: nextMessages,
        };
      }),
    );
  }

  function handleNewChat() {
    abortRef.current?.abort();
    const fresh = createEmptyConversation();
    setConversations((prev) => [fresh, ...prev]);
    setActiveId(fresh.id);
    setError(null);
    setLastFailedQuestion(null);
    setLoading(false);
  }

  function handleDeleteConversation(id: string) {
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (remaining.length === 0) {
        const fresh = createEmptyConversation();
        setActiveId(fresh.id);
        return [fresh];
      }
      if (activeId === id) {
        setActiveId(remaining[0].id);
      }
      return remaining;
    });
  }

  function handleSaveRename(id: string) {
    const clean = titleDraft.trim();
    if (clean) {
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, title: clean.slice(0, 60) } : c)),
      );
    }
    setEditingTitleId(null);
    setTitleDraft("");
  }

  async function handleCopyMessage(msg: RagChatMessage) {
    if (!navigator.clipboard) return;
    const text = [msg.text, ...(msg.keyPoints ?? []).map((p) => `- ${p}`)].join("\n");
    await navigator.clipboard.writeText(text);
    setCopiedId(msg.id);
    window.setTimeout(() => setCopiedId((curr) => (curr === msg.id ? null : curr)), 1500);
  }

  async function handleCopyCode(key: string, code: string) {
    if (!navigator.clipboard) return;
    await navigator.clipboard.writeText(code);
    setCopiedCodeKey(key);
    window.setTimeout(() => setCopiedCodeKey((curr) => (curr === key ? null : curr)), 1500);
  }

  async function submitQuestion(rawText: string, isRetry = false) {
    const trimmed = rawText.trim();
    if (trimmed.length < 3 || loading) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setLastFailedQuestion(null);
    setLoading(true);

    if (!isRetry) {
      const userMsg: RagChatMessage = {
        id: `user-${Date.now()}`,
        role: "user",
        text: trimmed,
      };
      updateActiveMessages((prev) => [...prev, userMsg], trimmed);
      setQuestion("");
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    }

    const nextHistory: MentorAskHistoryTurn[] = messages.slice(-4).map((m) => ({
      role: m.role,
      text: m.text.slice(0, 500),
    }));

    try {
      const resp = await fetch(`${resolveBackendBaseUrl()}/api/v1/mentor/ask`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          question: trimmed,
          concept_key: selectedConcept || null,
          problem_id: selectedProblem || null,
          history: nextHistory,
        }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const body = (await resp.json().catch(() => ({}))) as { detail?: string };
        throw new ApiError(resp.status, body.detail ?? `Request failed (${resp.status})`);
      }

      const data = (await resp.json()) as MentorAskResponse;
      const mentorMsg: RagChatMessage = {
        id: `mentor-${Date.now()}`,
        role: "mentor",
        text: data.answer,
        keyPoints: data.key_points,
        evidence: data.evidence,
        uncertainties: data.uncertainties,
        followUpQuestion: data.follow_up_question,
        degradedFallback: data.guardrail_flags.degraded_fallback,
      };
      updateActiveMessages((prev) => [...prev, mentorMsg]);
    } catch (err) {
      setLastFailedQuestion(trimmed);
      if (err instanceof DOMException && err.name === "AbortError") {
        setError("Generation stopped.");
      } else if (err instanceof ApiError) {
        if (err.status === 429) {
          setError("Rate limit or daily Mentor quota reached. Please wait briefly before retrying.");
        } else if (err.status === 503) {
          setError("AI Mentor is unavailable and no matching evidence was found for this question.");
        } else {
          setError(err.message);
        }
      } else {
        setError(err instanceof Error ? err.message : "Failed to reach Trackwise Mentor.");
      }
    } finally {
      setLoading(false);
    }
  }

  const conceptName = concepts.find((c) => c.key === selectedConcept)?.name ?? null;
  const problemTitle = problems.find((p) => p.id === selectedProblem)?.title ?? null;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left sidebar: conversation management */}
      <aside
        aria-label="Conversation history"
        className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3.5 lg:col-span-3"
      >
        <button
          type="button"
          onClick={handleNewChat}
          className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-3 py-1.5 text-[length:var(--text-xs)] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
        >
          <Plus size={14} weight="bold" aria-hidden="true" />
          <span>New chat</span>
        </button>

        <div className="space-y-1">
          <p className="px-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Previous conversations
          </p>
          <ul className="space-y-0.5">
            {conversations.map((conv) => {
              const isActive = conv.id === activeConv.id;
              return (
                <li
                  key={conv.id}
                  className={`group flex items-center justify-between gap-1 rounded-[var(--radius-sm)] px-2 py-1.5 text-[length:var(--text-xs)] ${
                    isActive
                      ? "bg-[var(--surface-elevated)] font-semibold text-[var(--text)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  }`}
                >
                  {editingTitleId === conv.id ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleSaveRename(conv.id);
                      }}
                      className="flex flex-1 gap-1"
                    >
                      <input
                        aria-label="Rename conversation"
                        value={titleDraft}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        onBlur={() => handleSaveRename(conv.id)}
                        autoFocus
                        className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg)] px-1.5 py-0.5 text-[length:var(--text-xs)] text-[var(--text)]"
                      />
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setActiveId(conv.id)}
                        className="min-w-0 flex-1 truncate text-left"
                      >
                        {conv.title}
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          aria-label={`Rename ${conv.title}`}
                          onClick={() => {
                            setEditingTitleId(conv.id);
                            setTitleDraft(conv.title);
                          }}
                          className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text)]"
                        >
                          <PencilSimple size={12} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${conv.title}`}
                          onClick={() => handleDeleteConversation(conv.id)}
                          className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                        >
                          <Trash size={12} aria-hidden="true" />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </aside>

      {/* Main conventional chat area */}
      <div className="flex min-h-[540px] flex-col overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] lg:col-span-9">
        {/* Compact chat header with expandable scope controls */}
        <header className="border-b border-[var(--border)] bg-[var(--bg)]/60 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Brain size={17} className="text-[var(--accent)]" aria-hidden="true" />
              <span className="truncate text-[length:var(--text-sm)] font-semibold text-[var(--text)]">
                {activeConv.title === "New conversation" ? "Trackwise Mentor" : activeConv.title}
              </span>
            </div>

            <details className="relative">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[length:var(--text-xs)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text)]">
                <SlidersHorizontal size={13} aria-hidden="true" />
                <span>
                  {conceptName || problemTitle
                    ? [conceptName, problemTitle].filter(Boolean).join(" · ")
                    : "Scope: All history"}
                </span>
              </summary>

              <div className="mt-2 flex flex-wrap items-end gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-[length:var(--text-xs)]">
                <div className="space-y-1">
                  <label
                    htmlFor={conceptSelectId}
                    className="block font-medium text-[var(--text-muted)]"
                  >
                    Concept scope
                  </label>
                  <select
                    id={conceptSelectId}
                    value={selectedConcept}
                    onChange={(e) => setSelectedConcept(e.target.value)}
                    className="min-h-[34px] rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[length:var(--text-xs)] text-[var(--text)]"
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
                    className="block font-medium text-[var(--text-muted)]"
                  >
                    Problem scope
                  </label>
                  <select
                    id={problemSelectId}
                    value={selectedProblem}
                    onChange={(e) => setSelectedProblem(e.target.value)}
                    className="min-h-[34px] max-w-[220px] rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[length:var(--text-xs)] text-[var(--text)]"
                  >
                    <option value="">All tracked problems</option>
                    {problems.map((problem) => (
                      <option key={problem.id} value={problem.id}>
                        {problem.title}
                      </option>
                    ))}
                  </select>
                </div>

                {conceptName || problemTitle ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedConcept("");
                      setSelectedProblem("");
                    }}
                    className="font-medium text-[var(--accent)] hover:underline"
                  >
                    Clear scope
                  </button>
                ) : null}
              </div>
            </details>
          </div>
        </header>

        {/* Scrollable messages stream */}
        <div
          role="log"
          aria-live="polite"
          aria-label="Trackwise Mentor conversation"
          className="flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6"
        >
          {messages.length === 0 ? (
            <div className="mx-auto flex max-w-xl flex-col items-center justify-center py-10 text-center">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
                <Brain size={20} aria-hidden="true" />
              </div>
              <h2 className="text-[length:var(--text-xl)] font-semibold text-[var(--text)]">
                Trackwise Mentor
              </h2>
              <p className="mt-1.5 text-[length:var(--text-sm)] text-[var(--text-muted)]">
                Understand your mistakes. Improve your problem-solving approach.
              </p>

              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void submitQuestion(prompt)}
                    className="rounded-full border border-[var(--border-strong)] bg-[var(--bg)] px-3.5 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <ul className="mx-auto max-w-3xl space-y-5">
              {messages.map((msg) => (
                <li
                  key={msg.id}
                  className={
                    msg.role === "user"
                      ? "ml-auto w-fit max-w-[85%] rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 py-2.5 text-[length:var(--text-sm)] text-[var(--text)]"
                      : "space-y-3 border-b border-[var(--border)]/60 pb-5 text-[length:var(--text-sm)] last:border-b-0"
                  }
                >
                  {msg.role === "user" ? (
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent)]">
                          <Brain size={14} aria-hidden="true" />
                          <span>Trackwise Mentor</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyMessage(msg)}
                          aria-label="Copy response"
                          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check size={12} aria-hidden="true" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy size={12} aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>

                      <ChatMarkdownBlock
                        text={msg.text}
                        copiedCodeKey={copiedCodeKey}
                        onCopyCode={(k, c) => void handleCopyCode(k, c)}
                      />

                      {msg.keyPoints && msg.keyPoints.length > 0 ? (
                        <ul className="list-disc space-y-1 pl-5 text-[var(--text-secondary)]">
                          {msg.keyPoints.map((point, idx) => (
                            <li key={`${msg.id}-kp-${idx}`}>{point}</li>
                          ))}
                        </ul>
                      ) : null}

                      {msg.followUpQuestion ? (
                        <button
                          type="button"
                          onClick={() => void submitQuestion(msg.followUpQuestion ?? "")}
                          className="inline-block rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-left text-[length:var(--text-xs)] text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
                        >
                          Follow up: <span className="text-[var(--text)]">{msg.followUpQuestion}</span>
                        </button>
                      ) : null}

                      {msg.evidence && msg.evidence.length > 0 ? (
                        <details className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[length:var(--text-xs)]">
                          <summary className="cursor-pointer font-medium text-[var(--ok)]">
                            Observed &amp; cited evidence ({msg.evidence.length})
                          </summary>
                          <ul className="mt-2 space-y-2">
                            {msg.evidence.map((ev) => {
                              const meta = SOURCE_META[ev.source_type];
                              const href = meta.href ? meta.href(ev) : null;
                              return (
                                <li
                                  key={`${ev.source_type}-${ev.source_id}`}
                                  className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] p-2.5"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-semibold text-[var(--text)]">
                                      {ev.label}
                                    </span>
                                    <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                                      {meta.group} · {meta.label}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-[var(--text-secondary)]">{ev.excerpt}</p>
                                  {href ? (
                                    <Link
                                      href={href}
                                      className="mt-1 inline-block font-medium text-[var(--accent)] hover:underline"
                                    >
                                      Open record
                                    </Link>
                                  ) : null}
                                </li>
                              );
                            })}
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
            <div className="mx-auto max-w-3xl pt-2">
              <SkeletonRows rows={2} />
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--danger-border)] bg-[var(--danger-soft)] p-3 text-[length:var(--text-sm)] text-[var(--danger)]"
            >
              <div className="flex items-center gap-2">
                <WarningCircle size={18} className="shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
              {lastFailedQuestion ? (
                <button
                  type="button"
                  onClick={() => void submitQuestion(lastFailedQuestion, true)}
                  className="inline-flex items-center gap-1 rounded border border-[var(--danger-border)] bg-[var(--surface)] px-2.5 py-1 text-[length:var(--text-xs)] font-semibold text-[var(--text)] hover:bg-[var(--surface-muted)]"
                >
                  <ArrowClockwise size={13} aria-hidden="true" />
                  <span>Retry</span>
                </button>
              ) : null}
            </div>
          ) : null}

          <div ref={streamEndRef} />
        </div>

        {/* Sticky bottom composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuestion(question);
          }}
          className="border-t border-[var(--border)] bg-[var(--bg)]/80 px-4 py-3"
        >
          <div className="mx-auto flex max-w-3xl items-end gap-2.5">
            <div className="min-w-0 flex-1">
              <label htmlFor={inputId} className="sr-only">
                Ask a question grounded in your Trackwise data
              </label>
              <textarea
                ref={textareaRef}
                id={inputId}
                rows={1}
                value={question}
                onChange={(e) => {
                  setQuestion(e.target.value);
                  autoResizeInput(e.target);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void submitQuestion(question);
                  }
                }}
                placeholder="Message Trackwise Mentor (Enter to send, Shift+Enter for new line)..."
                minLength={3}
                maxLength={1000}
                className="block max-h-44 min-h-[44px] w-full resize-none rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2.5 text-[length:var(--text-sm)] leading-6 text-[var(--text)] placeholder:text-[var(--text-muted)]"
              />
            </div>

            {loading ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 text-[length:var(--text-sm)] font-semibold text-[var(--danger)]"
              >
                <Stop size={16} aria-hidden="true" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={question.trim().length < 3}
                className="inline-flex h-[44px] shrink-0 items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 text-[length:var(--text-sm)] font-semibold text-[var(--accent-fg)] disabled:opacity-50"
              >
                <PaperPlaneRight size={16} aria-hidden="true" />
                <span>Ask Mentor</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
