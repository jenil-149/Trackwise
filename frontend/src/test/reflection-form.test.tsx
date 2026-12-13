import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReflectionForm } from "@/components/reflection-form";
import { ProblemStatusBadge } from "@/components/status-badge";

describe("ReflectionForm", () => {
  it("renders explicit 1 to 5 confidence rubric meanings and submits structured reflection", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "evt-1",
        user_id: "user-1",
        problem_id: "prob-1",
        independence_status: "hint_assisted",
        confidence_score: 4,
        hints_used_count: 1,
        editorial_viewed: false,
        solution_viewed: false,
        external_help_used: false,
        can_explain_approach: true,
        can_explain_complexity: true,
        can_explain_edge_cases: false,
        notes: null,
        created_at: "2026-12-13T00:00:00Z",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ReflectionForm problemId="prob-1" accessToken="token-123" />);

    expect(
      screen.getByText("Independent solve; can explain invariant and edge cases"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Used hints"));
    fireEvent.click(screen.getByLabelText(/4 - Solid/i));
    fireEvent.click(screen.getByRole("button", { name: "Save reflection" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.independence_status).toBe("hint_assisted");
    expect(body.confidence_score).toBe(4);
    expect(await screen.findByText("Reflection saved to your learning history.")).toBeInTheDocument();

    vi.unstubAllGlobals();
  });
});

describe("ProblemStatusBadge", () => {
  it("renders explicit text labels for every status", () => {
    const { rerender } = render(<ProblemStatusBadge status="New" />);
    expect(screen.getByText("New")).toBeInTheDocument();

    rerender(<ProblemStatusBadge status="Solved" />);
    expect(screen.getByText("Solved")).toBeInTheDocument();

    rerender(<ProblemStatusBadge status="Mastered" />);
    expect(screen.getByText("Mastered")).toBeInTheDocument();
  });
});
