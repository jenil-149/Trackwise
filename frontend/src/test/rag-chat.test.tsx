import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RagChatWorkspace } from "@/components/rag-chat-workspace";
import type { ConceptSummary, MentorAskResponse, ProblemSummary } from "@/types/api";

const CONCEPTS: ConceptSummary[] = [
  { id: "c1", key: "arrays_hashing", name: "Arrays & Hashing" },
  { id: "c2", key: "two_pointers", name: "Two Pointers" },
];

const PROBLEMS: ProblemSummary[] = [
  {
    id: "p1",
    provider: "leetcode",
    external_id: "1",
    slug: "two-sum",
    title: "Two Sum",
    difficulty: "Easy",
    concepts: [CONCEPTS[0]],
    user_status: "Attempted",
  },
];

function makeAskResponse(overrides: Partial<MentorAskResponse> = {}): MentorAskResponse {
  return {
    session_id: "sess-1",
    session_title: "Why do I keep getting off-by-one errors?",
    answer: "Use a strict upper bound (< size()) when iterating 0-based containers.",
    key_points: [
      "Avoid <= nums.size() in C++ loops.",
      "Trace empty and single-element inputs first.",
    ],
    evidence: [
      {
        source_type: "knowledge_chunk",
        source_id: "chunk-1",
        label: "Curated pattern note: Container Bounds",
        excerpt: "Use i < nums.size() rather than i <= nums.size().",
      },
    ],
    uncertainties: ["Runtime behavior depends on full test coverage."],
    follow_up_question: "Which loop bound would you like to verify next?",
    guardrail_flags: {
      leakage_blocked_and_rewritten: false,
      sparse_only_retrieval: false,
      degraded_fallback: false,
      unverified_citations_stripped: false,
    },
    model_version: "gemini-2.5-flash-lite",
    prompt_version: "rag-qa-v2",
    latency_ms: 42,
    ...overrides,
  };
}

function emptySessionsResponse() {
  return {
    ok: true,
    status: 200,
    json: async () => ({ items: [], total: 0 }),
  };
}

describe("RagChatWorkspace", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("renders starter prompts, sends scoped RAG question, persists session_id, and shows evidence", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(emptySessionsResponse())
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => makeAskResponse(),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<RagChatWorkspace accessToken="tok" concepts={CONCEPTS} problems={PROBLEMS} />);

    fireEvent.change(screen.getByLabelText("Concept scope"), {
      target: { value: "arrays_hashing" },
    });
    fireEvent.change(screen.getByLabelText("Problem scope"), {
      target: { value: "p1" },
    });

    fireEvent.change(screen.getByLabelText(/Ask a question grounded/i), {
      target: { value: "Why do I keep getting off-by-one errors?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ask Mentor" }));

    await waitFor(() => {
      expect(
        screen.getByText("Use a strict upper bound (< size()) when iterating 0-based containers."),
      ).toBeInTheDocument();
    });

    expect(screen.getByText("Avoid <= nums.size() in C++ loops.")).toBeInTheDocument();
    expect(screen.getByText(/Sources \(1\)/i)).toBeInTheDocument();

    const askCall = fetchMock.mock.calls.find(([url]) => String(url).includes("/api/v1/mentor/ask"));
    expect(askCall).toBeTruthy();
    const parsedBody = JSON.parse(String((askCall?.[1] as RequestInit).body));
    expect(parsedBody.concept_key).toBe("arrays_hashing");
    expect(parsedBody.problem_id).toBe("p1");
    expect(parsedBody.session_id).toBeNull();
  });

  it("loads persisted chat metadata, lazily loads thread messages, renames, and deletes", async () => {
    const fetchMock = vi
      .fn()
      // Initial list
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            {
              id: "sess-1",
              user_id: "u1",
              problem_id: null,
              session_type: "chat",
              title: "Binary search review",
              current_hint_level: 1,
              status: "active",
              created_at: "2026-12-20T10:00:00Z",
              updated_at: "2026-12-20T10:05:00Z",
            },
          ],
          total: 1,
        }),
      })
      // Lazy thread fetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          session: {
            id: "sess-1",
            user_id: "u1",
            problem_id: null,
            session_type: "chat",
            title: "Binary search review",
            current_hint_level: 1,
            status: "active",
            created_at: "2026-12-20T10:00:00Z",
            updated_at: "2026-12-20T10:05:00Z",
          },
          messages: [
            {
              id: "m1",
              session_id: "sess-1",
              user_id: "u1",
              role: "user",
              hint_level: null,
              question_preview: "Why does my binary search loop forever?",
              response_payload: {},
              cited_chunk_ids: [],
              created_at: "2026-12-20T10:00:00Z",
            },
            {
              id: "m2",
              session_id: "sess-1",
              user_id: "u1",
              role: "mentor",
              hint_level: null,
              response_payload: {
                answer: "Check your mid rounding when updating lo = mid.",
                key_points: ["Use mid = lo + (hi - lo) / 2"],
              },
              cited_chunk_ids: [],
              created_at: "2026-12-20T10:00:02Z",
            },
          ],
          citations: [],
        }),
      })
      // Rename PATCH
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: "sess-1",
          user_id: "u1",
          problem_id: null,
          session_type: "chat",
          title: "DP Revision",
          current_hint_level: 1,
          status: "active",
          created_at: "2026-12-20T10:00:00Z",
          updated_at: "2026-12-20T10:06:00Z",
        }),
      })
      // Delete DELETE
      .mockResolvedValueOnce({ ok: true, status: 204 });

    vi.stubGlobal("fetch", fetchMock);
    render(<RagChatWorkspace accessToken="tok" concepts={CONCEPTS} problems={PROBLEMS} />);

    const threadBtn = await screen.findByRole("button", { name: "Binary search review" });
    fireEvent.click(threadBtn);

    await waitFor(() => {
      expect(
        screen.getByText("Check your mid rounding when updating lo = mid."),
      ).toBeInTheDocument();
    });

    // Rename
    fireEvent.click(screen.getByRole("button", { name: "Rename Binary search review" }));
    const renameInput = screen.getByLabelText("Rename conversation");
    fireEvent.change(renameInput, { target: { value: "DP Revision" } });
    fireEvent.blur(renameInput);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "DP Revision" })).toBeInTheDocument();
    });

    // Delete
    fireEvent.click(screen.getByRole("button", { name: "Delete DP Revision" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "DP Revision" })).not.toBeInTheDocument();
    });
  });

  it("handles 429 and 503 API errors cleanly with accessible alerts and rolls back optimistic user bubble", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(emptySessionsResponse())
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ detail: "Quota reached" }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ detail: "Unavailable" }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<RagChatWorkspace accessToken="tok" concepts={CONCEPTS} problems={PROBLEMS} />);

    fireEvent.change(screen.getByLabelText(/Ask a question grounded/i), {
      target: { value: "Test quota" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ask Mentor" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Rate limit or daily Mentor quota/i);
    });
    expect(screen.queryByText("Test quota")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Ask a question grounded/i), {
      target: { value: "Test unavailable" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ask Mentor" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/unavailable and no matching evidence/i);
    });
  });

  it("supports creating a new chat session without legacy localStorage migration chrome", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(emptySessionsResponse()));

    render(<RagChatWorkspace accessToken="tok" concepts={CONCEPTS} problems={PROBLEMS} />);

    expect(screen.getByText("Recent")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Ask about your mistakes, recent submissions, or what concept to tackle next.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/RAG Mentor/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Import local chats/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /New chat/i }));
    expect(
      screen.getAllByRole("button", { name: /^Rename New conversation/i }).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("keeps loading active for a newer request when an aborted request settles", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    let resolveSecond!: (value: unknown) => void;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(emptySessionsResponse())
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<RagChatWorkspace accessToken="tok" concepts={CONCEPTS} problems={PROBLEMS} />);

    const input = screen.getByLabelText(/Ask a question grounded/i);
    fireEvent.change(input, { target: { value: "First question" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask Mentor" }));
    expect(screen.getByRole("button", { name: "Stop generation" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /New chat/i }));
    fireEvent.change(input, { target: { value: "Second question" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask Mentor" }));
    expect(screen.getByRole("button", { name: "Stop generation" })).toBeInTheDocument();

    rejectFirst(new DOMException("Aborted", "AbortError"));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Stop generation" })).toBeInTheDocument();
    });

    resolveSecond({
      ok: true,
      status: 200,
      json: async () => makeAskResponse({ answer: "Second reply arrived." }),
    });
    await waitFor(() => {
      expect(screen.getByText("Second reply arrived.")).toBeInTheDocument();
    });
  });
});
