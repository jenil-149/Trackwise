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
    prompt_version: "rag-qa-v1",
    latency_ms: 42,
    ...overrides,
  };
}

describe("RagChatWorkspace", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("renders starter prompts, sends scoped RAG question, and shows key points & evidence", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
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
        screen.getByText("Use a strict upper bound (< size()) when iterating 0-based containers.")
      ).toBeInTheDocument();
    });

    expect(screen.getByText("Avoid <= nums.size() in C++ loops.")).toBeInTheDocument();
    expect(screen.getByText(/Observed & cited evidence \(1\)/i)).toBeInTheDocument();

    const [, init] = fetchMock.mock.calls[0];
    const parsedBody = JSON.parse(String((init as RequestInit).body));
    expect(parsedBody.concept_key).toBe("arrays_hashing");
    expect(parsedBody.problem_id).toBe("p1");
  });

  it("handles 429 and 503 API errors cleanly with accessible alerts", async () => {
    const fetchMock = vi
      .fn()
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

    fireEvent.change(screen.getByLabelText(/Ask a question grounded/i), {
      target: { value: "Test unavailable" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ask Mentor" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/unavailable and no matching evidence/i);
    });
  });

  it("supports creating a new chat session and Trackwise Mentor intro without RAG jargon", () => {
    render(<RagChatWorkspace accessToken="tok" concepts={CONCEPTS} problems={PROBLEMS} />);

    expect(screen.getByText("Previous conversations")).toBeInTheDocument();
    expect(
      screen.getByText("Understand your mistakes. Improve your problem-solving approach."),
    ).toBeInTheDocument();
    expect(screen.getByText("Analyze my recurring mistakes.")).toBeInTheDocument();
    expect(screen.queryByText(/RAG Mentor/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /New chat/i }));
    expect(
      screen.getAllByRole("button", { name: /^Rename New conversation/i }).length,
    ).toBeGreaterThanOrEqual(2);
  });
});
