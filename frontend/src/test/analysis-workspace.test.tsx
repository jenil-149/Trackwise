import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AnalysisWorkspace } from "@/components/analysis-workspace";
import type { SubmissionAnalysis, SubmissionAnalysisHistory } from "@/types/api";

const BASE_HISTORY: SubmissionAnalysisHistory = {
  submission: {
    id: "sub-1",
    user_id: "user-1",
    problem_id: "prob-1",
    provider: "manual",
    external_submission_id: "ext-1",
    language: "cpp",
    outcome: "Wrong Answer",
    submitted_at: "2026-12-14T10:00:00Z",
    ingestion_status: "recorded",
    metadata: {},
    created_at: "2026-12-14T10:00:00Z",
  },
  latest: null,
  history: [],
  feedback: [],
};

const CREATED_ANALYSIS: SubmissionAnalysis = {
  id: "ana-1",
  user_id: "user-1",
  submission_id: "sub-1",
  problem_id: "prob-1",
  language: "cpp",
  analyser_version: "cpp-ts-0.1.0",
  rule_set_version: "rules-0.1.0",
  code_sha256: "a".repeat(64),
  code_bytes: 120,
  line_count: 8,
  parse_status: "parsed",
  parse_errors: [],
  features: {
    function_count: 1,
    max_function_lines: 6,
    max_loop_depth: 1,
    loop_count: 1,
    max_branch_depth: 1,
    recursive_functions: [],
    has_recursion_base_case_guard: null,
    subscript_access_count: 1,
    nested_scan_count: 0,
    repeated_call_in_loop_count: 0,
    size_subtraction_without_guard_count: 0,
    single_letter_non_loop_identifiers: [],
    comment_lines: 0,
    code_lines: 6,
  },
  findings: [
    {
      finding_key: "off_by_one:L3",
      pattern_code: "off_by_one",
      severity: "high",
      line_start: 3,
      line_end: 5,
      observed_evidence: "Lines 3-5: for-loop condition uses '<=' with '.size()'.",
      inferred_risk: "Potential out-of-bounds read on the final iteration.",
      uncertainty_note: "Static AST rules cannot prove whether index adjustments prevent overflow.",
      confidence: 0.8,
    },
  ],
  limitations: ["Static AST inspection does not execute code."],
  confidence: 0.8,
  created_at: "2026-12-14T10:05:00Z",
  submission_outcome: "Wrong Answer",
  related_historical_mistakes: [],
  feedback: [],
};

describe("AnalysisWorkspace", () => {
  it("shows Option C privacy disclosure, runs analysis explicitly, and submits feedback", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => CREATED_ANALYSIS,
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "fb-1",
          user_id: "user-1",
          target_type: "finding",
          target_id: "ana-1",
          finding_key: "off_by_one:L3",
          label: "useful",
          consent_for_eval: false,
          created_at: "2026-12-14T10:06:00Z",
          updated_at: "2026-12-14T10:06:00Z",
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<AnalysisWorkspace accessToken="tok-1" initialData={BASE_HISTORY} />);

    expect(screen.getByText(/Option C privacy: Your code is parsed in memory/i)).toBeInTheDocument();
    expect(screen.getByText("No analysis run yet for this submission")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Source code"), {
      target: { value: "int f(vector<int>& nums) { for (int i=0; i<=nums.size(); ++i) {} return 0; }" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run deterministic analysis" }));

    expect(
      await screen.findByText("Lines 3-5: for-loop condition uses '<=' with '.size()'."),
    ).toBeInTheDocument();
    expect(screen.getByText("Observed fact")).toBeInTheDocument();
    expect(screen.getByText("Possible risk")).toBeInTheDocument();

    // Switch to AST Metrics tab
    fireEvent.click(screen.getByRole("tab", { name: "AST Metrics" }));
    expect(screen.getByText("Max loop depth")).toBeInTheDocument();

    // Switch back and click Useful on the finding
    fireEvent.click(screen.getByRole("tab", { name: /Findings/i }));
    const usefulButtons = screen.getAllByRole("button", { name: "Useful" });
    fireEvent.click(usefulButtons[1]);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText("Feedback label saved for future offline evaluation."),
    ).toBeInTheDocument();

    vi.unstubAllGlobals();
  });
});
