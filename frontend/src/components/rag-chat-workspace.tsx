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
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { SkeletonRows } from "@/components/ui/primitives";
import { ApiError } from "@/lib/api";
import type {
  ConceptSummary,
  MentorAskResponse,
  MentorEvidenceItem,
  MentorEvidenceSourceType,
  MentorMessageResponse,
  MentorSessionDetailResponse,
  MentorSessionListResponse,
  MentorSessionResponse,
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
  persisted: boolean;
  loaded: boolean;
}

const STORAGE_KEY = "trackwise:mentor-chat:conversations:v2";
const PAGE_SIZE = 30;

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
    id: `draft-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    title: "New conversation",
    updatedAt: new Date().toISOString(),
    messages: [],
    persisted: false,
    loaded: true,
  };
}

function hydrateSessionMessages(rows: MentorMessageResponse[]): RagChatMessage[] {
  return rows.map((msg) => {
    if (msg.role === "user") {
      return {
        id: msg.id,
        role: "user",
        text: msg.question_preview ?? "",
      };
    }
    const payload = msg.response_payload ?? {};
    return {
      id: msg.id,
      role: "mentor",
      text: payload.answer ?? payload.hint ?? payload.summary ?? "",
      keyPoints: Array.isArray(payload.key_points) ? payload.key_points : undefined,
      evidence: Array.isArray(payload.evidence) ? payload.evidence : undefined,
      uncertainties: Array.isArray(payload.uncertainties) ? payload.uncertainties : undefined,
      followUpQuestion: payload.follow_up_question ?? payload.next_step_question,
      degradedFallback: Boolean(payload.guardrail_flags?.degraded_fallback),
    };
  });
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
  const [totalSessions, setTotalSessions] = useState<number>(0);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [hasLegacyLocal, setHasLegacyLocal] = useState(false);
  const [importingLocal, setImportingLocal] = useState(false);

  const [selectedConcept, setSelectedConcept] = useState("");
  const [selectedProblem, setSelectedProblem] = useState("");
  const [question, setQuestion] = useState("");
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedCodeKey, setCopiedCodeKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const threadCacheRef = useRef<Map<string, RagChatMessage[]>>(new Map());

  const fetchSessions = useCallback(
    async (offset = 0, append = false) => {
      setLoadingSessions(true);
      try {
        const resp = await fetch(
          `${resolveBackendBaseUrl()}/api/v1/mentor/sessions?session_type=chat&limit=${PAGE_SIZE}&offset=${offset}`,
          {
            headers: { Authorization: `Bearer ${accessToken}` },
          },
        );
        if (!resp.ok) return;
        const data = (await resp.json()) as MentorSessionListResponse;
        setTotalSessions(data.total);
        const mapped: StoredConversation[] = data.items.map((s) => ({
          id: s.id,
          title: s.title?.trim() || "New conversation",
          updatedAt: s.updated_at,
          messages: threadCacheRef.current.get(s.id) ?? [],
          persisted: true,
          loaded: threadCacheRef.current.has(s.id),
        }));
        setConversations((prev) => {
          if (append) {
            const seen = new Set(prev.map((c) => c.id));
            return [...prev, ...mapped.filter((c) => !seen.has(c.id))];
          }
          const mappedIds = new Set(mapped.map((c) => c.id));
          const preserved = prev.filter((c) => !mappedIds.has(c.id) && (!c.persisted || c.messages.length > 0));
          const merged = [...preserved, ...mapped];
          if (merged.length === 0) {
            const fresh = createEmptyConversation();
            setActiveId(fresh.id);
            return [fresh];
          }
          return merged;
        });
      } catch {
        // Keep current sidebar cleanly on transient network issues.
      } finally {
        setLoadingSessions(false);
      }
    },
    [accessToken],
  );

  useEffect(() => {
    void fetchSessions(0, false);
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Array<{ messages?: unknown[] }>;
        if (
          Array.isArray(parsed) &&
          parsed.some((c) => Array.isArray(c.messages) && c.messages.length > 0)
        ) {
          setHasLegacyLocal(true);
        }
      }
    } catch {
      // Ignore storage errors cleanly.
    }
  }, [fetchSessions]);

  const activeConv = conversations.find((c) => c.id === activeId) ?? conversations[0];
  const messages = activeConv?.messages ?? [];

  async function handleSelectConversation(conv: StoredConversation) {
    setActiveId(conv.id);
    setError(null);
    setLastFailedQuestion(null);
    if (!conv.persisted || conv.loaded) return;

    const cached = threadCacheRef.current.get(conv.id);
    if (cached) {
      setConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, messages: cached, loaded: true } : c)),
      );
      return;
    }

    setLoadingThread(true);
    try {
      const resp = await fetch(`${resolveBackendBaseUrl()}/api/v1/mentor/sessions/${conv.id}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!resp.ok) {
        throw new ApiError(resp.status, "Failed to load conversation history.");
      }
      const detail = (await resp.json()) as MentorSessionDetailResponse;
      const hydrated = hydrateSessionMessages(detail.messages);
      threadCacheRef.current.set(conv.id, hydrated);
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conv.id
            ? {
                ...c,
                title: detail.session.title?.trim() || c.title,
                messages: hydrated,
                loaded: true,
              }
            : c,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load conversation.");
    } finally {
      setLoadingThread(false);
    }
  }

  async function handleImportLegacyChats() {
    if (typeof window === "undefined" || importingLocal) return;
    setImportingLocal(true);
    setError(null);
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        setHasLegacyLocal(false);
        return;
      }
      const parsed = JSON.parse(raw) as Array<{
        title?: string;
        messages?: Array<{ role?: string; text?: string }>;
      }>;
      if (!Array.isArray(parsed)) {
        setHasLegacyLocal(false);
        return;
      }
      for (const conv of parsed.slice(0, 10)) {
        const firstUser = conv.messages?.find(
          (m) => m.role === "user" && typeof m.text === "string" && m.text.trim().length >= 3,
        );
        if (!firstUser?.text) continue;
        const resp = await fetch(`${resolveBackendBaseUrl()}/api/v1/mentor/ask`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            question: firstUser.text.trim().slice(0, 1000),
            session_id: null,
          }),
        });
        if (!resp.ok) {
          throw new ApiError(resp.status, "Legacy chat import failed.");
        }
      }
      window.localStorage.removeItem(STORAGE_KEY);
      setHasLegacyLocal(false);
      await fetchSessions(0, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to import local chats.");
    } finally {
      setImportingLocal(false);
    }
  }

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
          conv.title === "New conversation" && titleSeed ? titleSeed.slice(0, 44) : conv.title;
        if (conv.persisted) {
          threadCacheRef.current.set(conv.id, nextMessages);
        }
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

  async function handleDeleteConversation(conv: StoredConversation) {
    if (conv.persisted) {
      try {
        const resp = await fetch(`${resolveBackendBaseUrl()}/api/v1/mentor/sessions/${conv.id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!resp.ok && resp.status !== 204) {
          throw new ApiError(resp.status, "Failed to delete conversation.");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to delete conversation.");
        return;
      }
      threadCacheRef.current.delete(conv.id);
      setTotalSessions((t) => Math.max(0, t - 1));
    }

    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== conv.id);
      if (remaining.length === 0) {
        const fresh = createEmptyConversation();
        setActiveId(fresh.id);
        return [fresh];
      }
      if (activeId === conv.id) {
        setActiveId(remaining[0].id);
      }
      return remaining;
    });
  }

  async function handleSaveRename(conv: StoredConversation) {
    const clean = titleDraft.trim().slice(0, 80);
    setEditingTitleId(null);
    setTitleDraft("");
    if (!clean || clean === conv.title) return;

    const prevTitle = conv.title;
    setConversations((prev) => prev.map((c) => (c.id === conv.id ? { ...c, title: clean } : c)));
    if (!conv.persisted) return;

    try {
      const resp = await fetch(`${resolveBackendBaseUrl()}/api/v1/mentor/sessions/${conv.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ title: clean }),
      });
      if (!resp.ok) {
        throw new ApiError(resp.status, "Failed to rename conversation.");
      }
      const updated = (await resp.json()) as MentorSessionResponse;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conv.id ? { ...c, title: updated.title?.trim() || clean } : c,
        ),
      );
    } catch (err) {
      setConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, title: prevTitle } : c)),
      );
      setError(err instanceof Error ? err.message : "Failed to rename conversation.");
    }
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

    const tempUserId = `user-${Date.now()}`;
    const targetConv = activeConv;
    if (!isRetry) {
      const userMsg: RagChatMessage = {
        id: tempUserId,
        role: "user",
        text: trimmed,
      };
      updateActiveMessages((prev) => [...prev, userMsg], trimmed);
      setQuestion("");
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    }

    try {
      const resp = await fetch(`${resolveBackendBaseUrl()}/api/v1/mentor/ask`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          question: trimmed,
          session_id: targetConv.persisted ? targetConv.id : null,
          concept_key: selectedConcept || null,
          problem_id: selectedProblem || null,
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
      const resolvedId = data.session_id || targetConv.id;
      const resolvedTitle = data.session_title?.trim() || targetConv.title;

      setConversations((prev) => {
        const next = prev.map((conv) => {
          if (conv.id !== targetConv.id) return conv;
          const nextMessages = [...conv.messages, mentorMsg];
          if (data.session_id) {
            threadCacheRef.current.set(data.session_id, nextMessages);
          }
          return {
            ...conv,
            id: resolvedId,
            title: resolvedTitle,
            persisted: Boolean(data.session_id) || conv.persisted,
            loaded: true,
            updatedAt: new Date().toISOString(),
            messages: nextMessages,
          };
        });
        return next;
      });
      if (data.session_id && data.session_id !== targetConv.id) {
        setActiveId(data.session_id);
        setTotalSessions((t) => t + 1);
      }
    } catch (err) {
      if (!isRetry) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConv.id
              ? {
                  ...c,
                  title: c.persisted ? c.title : targetConv.title,
                  messages: c.messages.filter((m) => m.id !== tempUserId),
                }
              : c,
          ),
        );
      }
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
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      {/* Left rail: minimal conversation history */}
      <aside
        aria-label="Conversation history"
        className="flex shrink-0 flex-col gap-3 border-b border-[var(--border)] bg-[var(--sidebar)]/50 px-3 py-3 lg:w-64 lg:border-b-0 lg:border-r lg:py-4"
      >
        <button
          type="button"
          onClick={handleNewChat}
          className="inline-flex min-h-[38px] w-full items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-1.5 text-[length:var(--text-xs)] font-semibold text-[var(--text)] transition hover:bg-[var(--surface-elevated)]"
        >
          <Plus size={15} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
          <span>New chat</span>
        </button>

        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          <p className="px-2.5 text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Recent
          </p>
          <ul className="space-y-0.5">
            {conversations.map((conv) => {
              const isActive = conv.id === activeConv.id;
              return (
                <li
                  key={conv.id}
                  className={`group flex items-center justify-between gap-1 rounded-[var(--radius-sm)] px-3 py-1.5 text-[length:var(--text-xs)] transition ${
                    isActive
                      ? "bg-[var(--accent-soft)] font-semibold text-[var(--text)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  }`}
                >
                  {editingTitleId === conv.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSaveRename(conv);
                        }}
                        className="flex flex-1 gap-1"
                      >
                        <input
                          aria-label="Rename conversation"
                          value={titleDraft}
                          onChange={(e) => setTitleDraft(e.target.value)}
                          onBlur={() => void handleSaveRename(conv)}
                          autoFocus
                          className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg)] px-1.5 py-0.5 text-[length:var(--text-xs)] text-[var(--text)]"
                        />
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleSelectConversation(conv)}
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
                            onClick={() => void handleDeleteConversation(conv)}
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

          {conversations.filter((c) => c.persisted).length < totalSessions ? (
            <button
              type="button"
              disabled={loadingSessions}
              onClick={() =>
                void fetchSessions(conversations.filter((c) => c.persisted).length, true)
              }
              className="mt-1 w-full rounded-[var(--radius-sm)] border border-[var(--border)] px-2.5 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
            >
              {loadingSessions ? "Loading..." : "Load more"}
            </button>
          ) : null}

          {hasLegacyLocal ? (
            <button
              type="button"
              disabled={importingLocal}
              onClick={() => void handleImportLegacyChats()}
              className="mt-2 w-full rounded-[var(--radius-sm)] border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2.5 py-1.5 text-[length:var(--text-xs)] font-medium text-[var(--brand-strong)] hover:opacity-90 disabled:opacity-50"
            >
              {importingLocal ? "Importing..." : "Import local chats"}
            </button>
          ) : null}
        </div>
      </aside>

      {/* Open Gemini-style chat canvas */}
      <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg)]">
        {/* Minimal top bar */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <Brain size={18} className="text-[var(--accent)]" aria-hidden="true" />
            <span className="truncate text-[length:var(--text-sm)] font-semibold text-[var(--text)]">
              {activeConv.title === "New conversation" ? "Trackwise Mentor" : activeConv.title}
            </span>
          </div>

          <details className="relative">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-[var(--radius-sm)] px-3 py-1.5 text-[length:var(--text-xs)] text-[var(--text-secondary)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--text)]">
              <SlidersHorizontal size={14} aria-hidden="true" />
              <span>
                {conceptName || problemTitle
                  ? [conceptName, problemTitle].filter(Boolean).join(" · ")
                  : "All history"}
              </span>
            </summary>

            <div className="absolute right-0 z-20 mt-2 flex min-w-[260px] flex-col gap-3 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3.5 text-[length:var(--text-xs)] shadow-lg">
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
                  className="self-start font-medium text-[var(--accent)] hover:underline"
                >
                  Clear scope
                </button>
              ) : null}
            </div>
          </details>
        </header>

        {/* Scrollable messages stream */}
        <div
          role="log"
          aria-live="polite"
          aria-label="Trackwise Mentor conversation"
          className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6"
        >
          {loadingThread ? (
            <div className="mx-auto max-w-3xl py-6">
              <SkeletonRows rows={3} />
            </div>
          ) : messages.length === 0 ? (
            <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center py-8 text-center">
              <Brain size={32} className="mb-3 text-[var(--accent)]" aria-hidden="true" />
              <h1 className="text-2xl font-semibold tracking-tight text-[var(--text)] sm:text-3xl">
                What should we work on?
              </h1>
              <p className="mt-2 text-[length:var(--text-sm)] text-[var(--text-muted)]">
                Ask about your mistakes, recent submissions, or what concept to tackle next.
              </p>

              <div className="mt-7 flex flex-wrap justify-center gap-2">
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void submitQuestion(prompt)}
                    className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)]"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <ul className="mx-auto max-w-3xl space-y-6">
              {messages.map((msg) => (
                <li
                  key={msg.id}
                  className={
                    msg.role === "user"
                      ? "ml-auto w-fit max-w-[82%] rounded-[var(--radius-lg)] bg-[var(--surface-elevated)] px-5 py-3 text-[length:var(--text-sm)] text-[var(--text)]"
                      : "flex gap-3.5 text-[length:var(--text-sm)]"
                  }
                >
                  {msg.role === "user" ? (
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                  ) : (
                    <>
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent-soft)] text-[var(--accent)]">
                        <Brain size={15} aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1 space-y-3">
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

                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[length:var(--text-xs)] text-[var(--text-muted)]">
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg)}
                            aria-label="Copy response"
                            className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2.5 py-1 text-[var(--text-muted)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check size={13} aria-hidden="true" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy size={13} aria-hidden="true" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>

                          {msg.followUpQuestion ? (
                            <button
                              type="button"
                              onClick={() => void submitQuestion(msg.followUpQuestion ?? "")}
                              className="rounded-[var(--radius-sm)] bg-[var(--surface)] px-3 py-1 text-left text-[var(--text-secondary)] transition hover:bg-[var(--surface-elevated)] hover:text-[var(--text)]"
                            >
                              {msg.followUpQuestion}
                            </button>
                          ) : null}
                        </div>

                        {msg.evidence && msg.evidence.length > 0 ? (
                          <details className="text-[length:var(--text-xs)]">
                            <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">
                              Sources ({msg.evidence.length})
                            </summary>
                            <ul className="mt-2 space-y-2 border-l-2 border-[var(--border)] pl-3">
                              {msg.evidence.map((ev) => {
                                const meta = SOURCE_META[ev.source_type];
                                const href = meta.href ? meta.href(ev) : null;
                                return (
                                  <li key={`${ev.source_type}-${ev.source_id}`} className="space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-semibold text-[var(--text)]">
                                        {ev.label}
                                      </span>
                                      <span className="text-[11px] text-[var(--text-muted)]">
                                        {meta.group} · {meta.label}
                                      </span>
                                    </div>
                                    <p className="text-[var(--text-secondary)]">{ev.excerpt}</p>
                                    {href ? (
                                      <Link
                                        href={href}
                                        className="inline-block font-medium text-[var(--accent)] hover:underline"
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
                      </div>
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

        {/* Gemini-style pill composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuestion(question);
          }}
          className="shrink-0 px-4 pb-4 pt-2 sm:px-6"
        >
          <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 py-2 shadow-sm transition focus-within:border-[var(--accent)]">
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
                placeholder="Ask Trackwise Mentor..."
                minLength={3}
                maxLength={1000}
                className="block max-h-40 min-h-[36px] w-full resize-none bg-transparent py-1.5 text-[length:var(--text-sm)] leading-6 text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus-visible:!outline-none focus-visible:!shadow-none"
              />
            </div>

            {loading ? (
              <button
                type="button"
                aria-label="Stop generation"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--danger-soft)] text-[var(--danger)] transition hover:opacity-90"
              >
                <Stop size={16} weight="fill" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                aria-label="Ask Mentor"
                disabled={question.trim().length < 3}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent)] text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-40"
              >
                <PaperPlaneRight size={16} weight="fill" aria-hidden="true" />
              </button>
            )}
          </div>
          <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-[var(--text-muted)]">
            Answers are grounded in your Trackwise history. Verify important details before relying on them.
          </p>
        </form>
      </div>
    </div>
  );
}
