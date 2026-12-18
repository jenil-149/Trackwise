import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MentorDrawer } from "@/components/mentor-drawer";
import type {
  MentorSessionDetailResponse,
  MentorSessionResponse,
  MentorTurnResponse,
} from "@/types/api";

const PROBLEM_ID = "00000000-0000-0000-0000-000000000101";
const SUBMISSION_ID = "00000000-0000-0000-0000-000000000202";
const SESSION_ID = "00000000-0000-0000-0000-000000000303";

function makeTurn(overrides: Partial<MentorTurnResponse> = {}): MentorTurnResponse {
  return {
    session_id: SESSION_ID,
    message_id: "00000000-0000-0000-0000-000000000404",
    problem_id: PROBLEM_ID,
    submission_id: SUBMISSION_ID,
    hint_level: 1,
    max_hint_level: 5,
    summary: "Think about constant-time lookup structures.",
    hint: "Instead of scanning backwards every iteration, track what you have seen so far.",
    evidence: [
      {
        source_type: "knowledge_chunk",
        source_id: "00000000-0000-0000-0000-000000000505",
        label: "Curated pattern note: Complement Lookup",
        excerpt: "Store previously scanned numbers in a hash map for O(1) complement lookup.",
      },
    ],
    uncertainties: ["Runtime input constraints are not fully verified without running tests."],
    next_step_question: "Which value serves best as your map key?",
    solution_revealed: false,
    guardrail_flags: {
      leakage_blocked_and_rewritten: false,
      sparse_only_retrieval: false,
      degraded_fallback: false,
      unverified_citations_stripped: false,
    },
    model_version: "gemini-2.5-flash-lite",
    prompt_version: "mentor-v1",
    latency_ms: 145,
    idempotent_replay: false,
    ...overrides,
  };
}

describe("MentorDrawer", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
  });

  it("opens, shows loading/empty states, closes on Escape, and restores focus", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ items: [], total: 0 }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MentorDrawer
        accessToken="tok-1"
        problemId={PROBLEM_ID}
        problemTitle="Two Sum"
        initialSourceCode="SECRET_UNSUBMITTED_SOURCE_CODE_OPEN_CHECK"
        triggerLabel="Open AI Mentor"
      />,
    );

    const trigger = screen.getByRole("button", { name: "Open AI Mentor" });
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("open");
    expect(dialog.className).toContain("w-full");
    expect(dialog.className).toContain("max-w-xl");

    await waitFor(() => {
      expect(
        screen.getByText(/Request Level 1 conceptual direction when you need a nudge/i),
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][1]?.method ?? "GET")).toBe("GET");
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(
      "SECRET_UNSUBMITTED_SOURCE_CODE_OPEN_CHECK",
    );

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => {
      expect(dialog).not.toHaveAttribute("open");
    });
    expect(document.activeElement).toBe(trigger);
  });

  it("restores existing session with citations and supports Level progression + Clarify + Complete", async () => {
    const existingSession: MentorSessionResponse = {
      id: SESSION_ID,
      user_id: "user-1",
      problem_id: PROBLEM_ID,
      submission_id: SUBMISSION_ID,
      current_hint_level: 1,
      status: "active",
      created_at: "2026-12-16T10:00:00Z",
      updated_at: "2026-12-16T10:01:00Z",
    };
    const sessionDetail: MentorSessionDetailResponse = {
      session: existingSession,
      messages: [
        {
          id: "msg-u1",
          session_id: SESSION_ID,
          user_id: "user-1",
          role: "user",
          hint_level: 1,
          question_preview: "Why is nested scan slow?",
          response_payload: {},
          cited_chunk_ids: [],
          created_at: "2026-12-16T10:00:05Z",
        },
        {
          id: "msg-m1",
          session_id: SESSION_ID,
          user_id: "user-1",
          role: "mentor",
          hint_level: 1,
          response_payload: {
            summary: "Nested linear scan leads to O(n^2) passes.",
            hint: "Use a constant-time lookup for seen numbers.",
            evidence: makeTurn().evidence,
            uncertainties: ["Memory overhead trades O(n) space."],
            next_step_question: "What happens with duplicates?",
            solution_revealed: false,
            guardrail_flags: {
              leakage_blocked_and_rewritten: false,
              sparse_only_retrieval: true,
              degraded_fallback: false,
              unverified_citations_stripped: false,
            },
          },
          cited_chunk_ids: ["00000000-0000-0000-0000-000000000505"],
          model_version: "gemini-2.5-flash-lite",
          prompt_version: "mentor-v1",
          latency_ms: 110,
          created_at: "2026-12-16T10:00:10Z",
        },
      ],
      citations: [],
    };

    const clarifyTurn = makeTurn({
      message_id: "msg-m1-clarify",
      hint_level: 1,
      summary: "Clarifying index vs value storage.",
      hint: "Store the array value as the hash key and its index as the map value.",
    });
    const level2Turn = makeTurn({
      message_id: "msg-m2",
      hint_level: 2,
      summary: "Decompose the single-pass invariant.",
      hint: "Check complement existence before inserting current element to avoid reusing the same index.",
    });
    const completedSession: MentorSessionResponse = {
      ...existingSession,
      current_hint_level: 2,
      status: "completed",
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [existingSession], total: 1 }) })
      .mockResolvedValueOnce({ ok: true, json: async () => sessionDetail })
      .mockResolvedValueOnce({ ok: true, json: async () => clarifyTurn })
      .mockResolvedValueOnce({ ok: true, json: async () => level2Turn })
      .mockResolvedValueOnce({ ok: true, json: async () => completedSession });
    vi.stubGlobal("fetch", fetchMock);

    render(<MentorDrawer accessToken="tok-1" problemId={PROBLEM_ID} problemTitle="Two Sum" />);
    fireEvent.click(screen.getByRole("button", { name: "Open AI Mentor" }));

    await waitFor(() => {
      expect(screen.getByText(/Nested linear scan leads to O\(n\^2\) passes/i)).toBeInTheDocument();
    });
    expect(screen.getByText("Level 1 / 5")).toBeInTheDocument();
    expect(screen.getByText("Stored note")).toBeInTheDocument();
    expect(screen.getByText(/Memory overhead trades O\(n\) space/i)).toBeInTheDocument();
    expect(screen.getByText("Keyword fallback")).toBeInTheDocument();

    // Clarify stays at Level 1 (advance_level: false)
    fireEvent.change(screen.getByLabelText(/Question or focus/i), {
      target: { value: "Key or value?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Clarify Level 1" }));

    await waitFor(() => {
      expect(screen.getByText(/Store the array value as the hash key/i)).toBeInTheDocument();
    });
    const clarifyBody = JSON.parse(String(fetchMock.mock.calls[2][1].body));
    expect(clarifyBody.advance_level).toBe(false);

    // Advance +1 moves Level 1 -> Level 2
    fireEvent.click(screen.getByRole("button", { name: /Request next hint \(Level 2\)/i }));
    await waitFor(() => {
      expect(screen.getByText("Level 2 / 5")).toBeInTheDocument();
    });
    const advanceBody = JSON.parse(String(fetchMock.mock.calls[3][1].body));
    expect(advanceBody.advance_level).toBe(true);

    // Complete session transitions to Start new session state
    fireEvent.click(screen.getByRole("button", { name: "Complete" }));
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Start new session \(Level 1\)/i }),
      ).toBeInTheDocument();
    });
    const patchBody = JSON.parse(String(fetchMock.mock.calls[4][1].body));
    expect(patchBody.status).toBe("completed");
  });

  it("enforces explicit consent and privacy notice in transient code review mode", async () => {
    const reviewTurn = makeTurn({
      hint_level: 1,
      model_version: "deterministic-fallback",
      guardrail_flags: {
        leakage_blocked_and_rewritten: false,
        sparse_only_retrieval: true,
        degraded_fallback: true,
        unverified_citations_stripped: false,
      },
      summary: "Deterministic fallback check on loop bound.",
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [], total: 0 }) })
      .mockResolvedValueOnce({ ok: true, json: async () => reviewTurn });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MentorDrawer
        accessToken="tok-1"
        problemId={PROBLEM_ID}
        submissionId={SUBMISSION_ID}
        initialSourceCode={"int solve() { return 0; }"}
        initialLanguage="cpp"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open AI Mentor" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Transient code review" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Transient code review" }));
    expect(
      screen.getByText(/raw source code is inspected transiently in memory and is never saved/i),
    ).toBeInTheDocument();

    const submitBtn = screen.getByRole("button", { name: "Review code (Level 1)" });
    expect(submitBtn).toBeDisabled();

    fireEvent.click(
      screen.getByLabelText(/I consent to transient external review without saving my source code/i),
    );
    expect(submitBtn).toBeEnabled();

    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText("Curated fallback")).toBeInTheDocument();
    });
    expect(fetchMock.mock.calls[1][0]).toContain("/api/v1/mentor/review");
    const reviewBody = JSON.parse(String(fetchMock.mock.calls[1][1].body));
    expect(reviewBody.consent_confirmed).toBe(true);
    expect(reviewBody.source_code).toBe("int solve() { return 0; }");
  });

  it("renders role=alert messages cleanly on 429 quota, 503 outage, and 409 conflict", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [], total: 0 }) })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ detail: "Daily AI Mentor quota (30/day) reached." }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({
          detail: "AI Mentor is temporarily unavailable and no curated evidence matched.",
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: async () => ({ detail: "Mentor session state changed concurrently." }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<MentorDrawer accessToken="tok-1" problemId={PROBLEM_ID} />);
    fireEvent.click(screen.getByRole("button", { name: "Open AI Mentor" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Request Level 1 hint" })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole("button", { name: "Request Level 1 hint" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Daily AI Mentor quota/i);
    });

    fireEvent.click(screen.getByRole("button", { name: "Request Level 1 hint" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/temporarily unavailable/i);
    });

    fireEvent.click(screen.getByRole("button", { name: "Request Level 1 hint" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/changed concurrently/i);
    });
    expect(screen.getByRole("button", { name: "Reload session" })).toBeInTheDocument();
  });

  it("renders concise multi-bullet hints cleanly as structured list items", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ items: [], total: 0 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () =>
          makeTurn({
            hint: "- Track seen elements in a hash map.\n- Compute target - current before inserting.",
          }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<MentorDrawer accessToken="tok" problemId={PROBLEM_ID} problemTitle="Two Sum" />);
    fireEvent.click(screen.getByRole("button", { name: /AI Mentor/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Request Level 1 hint" })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole("button", { name: "Request Level 1 hint" }));

    await waitFor(() => {
      expect(screen.getByText("Track seen elements in a hash map.")).toBeInTheDocument();
      expect(
        screen.getByText("Compute target - current before inserting.")
      ).toBeInTheDocument();
    });
  });
});
