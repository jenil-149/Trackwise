import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AnalyticsPanel } from "@/components/analytics-panel";
import { AppNav } from "@/components/app-nav";
import { DashboardPanel } from "@/components/dashboard-panel";
import { ProductPreviewTabs } from "@/components/landing-previews";
import { LlmFeedbackPanel } from "@/components/llm-feedback-panel";
import { AppShell } from "@/components/ui/app-shell";
import { WorkoutPanel } from "@/components/workout-panel";
import type {
  AnalyticsResponse,
  LearnerProfileResponse,
  SubmissionAnalysis,
  WorkoutResponse,
} from "@/types/api";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signOut: vi.fn().mockResolvedValue({}) } }),
}));

const MOCK_ANALYSIS: SubmissionAnalysis = {
  id: "ana-1",
  user_id: "u1",
  submission_id: "sub-1",
  problem_id: "p1",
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
    subscript_access_count: 0,
    nested_scan_count: 0,
    repeated_call_in_loop_count: 0,
    size_subtraction_without_guard_count: 0,
    single_letter_non_loop_identifiers: [],
    comment_lines: 0,
    code_lines: 6,
  },
  findings: [],
  limitations: [],
  confidence: 0.85,
  created_at: "2026-12-15T10:00:00Z",
  related_historical_mistakes: [],
  feedback: [],
};

describe("Sprint 3 Frontend UI", () => {
  it("renders AppShell grouped sidebar, active state, and mobile menu", () => {
    render(
      <AppShell userEmail="dev@example.com">
        <p>Body</p>
      </AppShell>,
    );
    expect(screen.getByText("Workspace")).toBeInTheDocument();
    expect(screen.getByText("Review")).toBeInTheDocument();
    const dashLink = screen.getByRole("link", { name: "Dashboard" });
    expect(dashLink.getAttribute("aria-current")).toBe("page");

    const toggle = screen.getByRole("button", { name: /open navigation menu/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("renders AppNav responsive mobile menu and Sprint 3 navigation routes", () => {
    render(<AppNav userEmail="dev@example.com" />);
    const toggle = screen.getByRole("button", { name: /open navigation menu/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByRole("link", { name: /workout/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole("link", { name: /analytics/i }).length).toBeGreaterThanOrEqual(1);
  });

  it("DashboardPanel keeps Solved separate from Mastered and highlights Insufficient Evidence", () => {
    const profile: LearnerProfileResponse = {
      user_id: "u1",
      insufficient_evidence_count: 1,
      weak_count: 0,
      developing_count: 0,
      proficient_count: 0,
      strong_count: 0,
      mastered_problem_count: 0,
      solved_problem_count: 2,
      active_mistake_patterns: [],
      concepts: [
        {
          concept_id: "c1",
          concept_key: "arrays_hashing",
          concept_name: "Arrays & Hashing",
          mastery_state: "insufficient_evidence",
          confidence: 0.25,
          evidence_count: 2,
          verified_evidence_count: 0,
          unreflected_accepted_count: 2,
          distinct_problem_count: 2,
          rule_version: "mastery-0.1.0",
          evidence_summary: {},
          mapped_problem_count: 3,
          active_mistake_count: 0,
        },
      ],
    };

    render(<DashboardPanel profile={profile} />);
    expect(screen.getAllByText(/insufficient evidence/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/2 accepted attempt\(s\) awaiting reflection/i)).toBeTruthy();
  });

  it("WorkoutPanel displays workload cap, overdue backlog, pull action, and defer dialog", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    });

    const initialWorkout: WorkoutResponse = {
      daily_workload_limit: 1,
      due_today_count: 1,
      overdue_count: 1,
      completed_today_count: 0,
      remaining_capacity: 1,
      timezone: "UTC",
      due_today: [
        {
          id: "rec-1",
          user_id: "u1",
          problem_id: "prob-1",
          problem_slug: "two-sum",
          problem_title: "Two Sum",
          problem_difficulty: "Easy",
          concept_id: "c1",
          concept_key: "arrays_hashing",
          concept_name: "Arrays & Hashing",
          action_type: "transfer_practice",
          status: "pending",
          priority_tier: 2,
          priority_score: 85,
          reason: "Address weak Arrays & Hashing performance.",
          evidence_refs: ["concept:arrays_hashing"],
          algorithm_due_at: "2026-12-14T10:00:00Z",
          scheduled_for_date: "2026-12-15",
          manual_pulled: false,
          is_exploratory: false,
          created_at: "2026-12-14T10:00:00Z",
          updated_at: "2026-12-14T10:00:00Z",
        },
      ],
      overdue_backlog: [
        {
          id: "rec-2",
          user_id: "u1",
          problem_id: "prob-2",
          problem_slug: "valid-anagram",
          problem_title: "Valid Anagram",
          problem_difficulty: "Easy",
          concept_id: "c1",
          concept_key: "arrays_hashing",
          concept_name: "Arrays & Hashing",
          action_type: "same_problem_recall",
          status: "pending",
          priority_tier: 2,
          priority_score: 75,
          reason: "Overdue spaced review.",
          evidence_refs: [],
          algorithm_due_at: "2026-12-13T10:00:00Z",
          scheduled_for_date: "2026-12-13",
          manual_pulled: false,
          is_exploratory: false,
          created_at: "2026-12-13T10:00:00Z",
          updated_at: "2026-12-13T10:00:00Z",
        },
      ],
    };

    const pullMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...initialWorkout,
        due_today: [...initialWorkout.due_today, { ...initialWorkout.overdue_backlog[0], manual_pulled: true }],
        overdue_backlog: [],
        overdue_count: 0,
        due_today_count: 2,
      }),
    });
    vi.stubGlobal("fetch", pullMock);

    render(<WorkoutPanel accessToken="tok" initialWorkout={initialWorkout} />);
    expect(screen.getByText(/overdue backlog \(1\)/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /defer/i }));
    expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    fireEvent.click(screen.getByRole("button", { name: /pull 1 task into today/i }));
    await waitFor(() => {
      expect(screen.getByText(/no overflow tasks in your backlog/i)).toBeTruthy();
    });
    vi.unstubAllGlobals();
  });

  it("AnalyticsPanel switches window and renders accessible daily series table", async () => {
    const initial: AnalyticsResponse = {
      window_days: 30,
      timezone: "Asia/Kolkata",
      problem_status_counts: { New: 1, Attempted: 0, Solved: 2, Mastered: 1 },
      concept_mastery_counts: {
        insufficient_evidence: 10,
        weak: 1,
        developing: 1,
        proficient: 0,
        strong: 0,
      },
      mistake_lifecycle_counts: { observing: 0, open: 1, improving: 0, resolved: 0, reopened: 0 },
      solve_independence_breakdown: {
        independent_reflections: 1,
        assisted_reflections: 0,
        total_submissions: 3,
        accepted_submissions: 2,
        unreflected_accepted_submissions: 1,
      },
      recommendation_outcomes: { completed: 1, skipped: 0, deferred: 0 },
      daily_series: [{ date: "2026-12-14", submissions: 3, accepted: 2, reflections: 1 }],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ...initial, window_days: 7 }),
      }),
    );

    render(<AnalyticsPanel accessToken="tok" initialAnalytics={initial} />);
    expect(screen.getByRole("region", { name: /submissions, accepted verdicts/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /last 7d/i }));
    await waitFor(() => {
      expect(screen.getByText(/daily activity log \(7d\)/i)).toBeTruthy();
    });
    vi.unstubAllGlobals();
  });

  it("LlmFeedbackPanel enforces consent, handles 409 mismatch, and displays advisory feedback", async () => {
    const { rerender } = render(
      <LlmFeedbackPanel
        accessToken="tok"
        submissionId="sub-1"
        latestAnalysis={MOCK_ANALYSIS}
        sourceCode="int f() { return 0; }"
        llmEnabled={false}
        initialItems={[]}
        feedbackMap={{}}
        busyFeedbackKey={null}
        onFeedback={vi.fn()}
      />,
    );
    expect(screen.getByText(/gemini disabled/i)).toBeTruthy();

    rerender(
      <LlmFeedbackPanel
        accessToken="tok"
        submissionId="sub-1"
        latestAnalysis={MOCK_ANALYSIS}
        sourceCode="int f() { return 0; }"
        llmEnabled={true}
        initialItems={[]}
        feedbackMap={{}}
        busyFeedbackKey={null}
        onFeedback={vi.fn()}
      />,
    );

    const requestBtn = screen.getByRole("button", { name: /request gemini review/i });
    expect((requestBtn as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("checkbox"));
    expect((requestBtn as HTMLButtonElement).disabled).toBe(false);

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 409,
          json: async () => ({
            detail: { message: "Hash mismatch", error_code: "code_sha256_mismatch" },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            id: "llm-1",
            user_id: "u1",
            submission_id: "sub-1",
            analysis_id: "ana-1",
            code_sha256: "a".repeat(64),
            llm_provider: "gemini",
            llm_model_version: "gemini-2.5-flash-lite",
            prompt_version: "llm-v1",
            status: "succeeded",
            consent_confirmed: true,
            latency_ms: 410,
            created_at: "2026-12-15T10:01:00Z",
            feedback: {
              summary: "Good concise helper.",
              time_complexity_note: "O(1)",
              space_complexity_note: "O(1)",
              readability_and_style: [],
              edge_cases: ["Consider negative inputs."],
              issues: [],
              study_next: "Practice invariants.",
              advisory_note: "Advisory only.",
            },
          }),
        }),
    );

    fireEvent.click(requestBtn);
    await waitFor(() => {
      expect(screen.getByText(/code changed since last local analysis/i)).toBeTruthy();
    });

    fireEvent.click(requestBtn);
    await waitFor(() => {
      expect(screen.getByText(/good concise helper/i)).toBeTruthy();
      expect(screen.getByText(/advisory only\./i)).toBeTruthy();
    });
    vi.unstubAllGlobals();
  });

  it("ProductPreviewTabs switches between Dashboard, Mistake history, Submission analysis, and Adaptive workout", () => {
    render(<ProductPreviewTabs />);
    expect(screen.getByText(/Arrays & Hashing/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Mistake history" }));
    expect(screen.getByText(/Single observation vs\. confirmed recurring pattern/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Submission analysis" }));
    expect(screen.getByText(/Inferred risk: quadratic scan on large input/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Adaptive workout" }));
    expect(screen.getByText(/Reinforce Sliding Window bounds without hints/i)).toBeInTheDocument();
  });
});
