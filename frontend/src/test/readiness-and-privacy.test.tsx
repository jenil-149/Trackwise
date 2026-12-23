import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountPrivacyPanel } from "@/components/account-privacy-panel";
import { ExtensionConnectPanel } from "@/components/extension-connect-panel";
import { ReadinessWorkspace } from "@/components/readiness-workspace";
import type { ProblemSummary, ReadinessOverviewResponse } from "@/types/api";

const pushMock = vi.fn();
const refreshMock = vi.fn();
const signOutMock = vi.fn().mockResolvedValue({});
const getSessionMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      signOut: signOutMock,
      getSession: getSessionMock,
    },
  }),
}));

const MOCK_PROBLEMS: ProblemSummary[] = [
  {
    id: "00000000-0000-0000-0000-000000000101",
    provider: "leetcode",
    external_id: "1",
    slug: "two-sum",
    title: "Two Sum",
    difficulty: "Easy",
    concepts: [],
    user_status: "Solved",
  },
];

function makeOverview(
  overrides: Partial<ReadinessOverviewResponse> = {},
): ReadinessOverviewResponse {
  return {
    rubric_version: "readiness-0.1.0",
    disclaimer: "Rubric-based skill assessment, not a hiring prediction.",
    ready_count: 0,
    developing_count: 1,
    needs_work_count: 0,
    insufficient_evidence_count: 7,
    dimensions: [
      {
        dimension: "approach_selection",
        label: "Approach selection",
        rubric_description: "Identifies a fitting strategy and explains why.",
        status: "developing",
        score: 3,
        evidence_count: 1,
        strengths: ["1 explanation(s) justify pattern choice."],
        gaps: [],
        recommended_next_action: "Compare alternative approaches.",
        evidence_refs: ["explanations:1"],
      },
      {
        dimension: "correctness_reasoning",
        label: "Correctness reasoning",
        rubric_description: "States invariants or base cases.",
        status: "insufficient_evidence",
        score: null,
        evidence_count: 0,
        strengths: [],
        gaps: ["No invariant notes recorded yet."],
        recommended_next_action: "Write a 1-sentence invariant.",
        evidence_refs: [],
      },
    ],
    recent_assessments: [],
    ...overrides,
  };
}

describe("Sprint 6 Frontend Readiness, Pairing & Privacy", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    pushMock.mockReset();
    refreshMock.mockReset();
    signOutMock.mockClear();
    getSessionMock.mockReset();

    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    });
  });

  it("renders rubric dimensions honestly and submits explanation assessments", async () => {
    const updatedOverview = makeOverview({
      ready_count: 1,
      developing_count: 1,
      insufficient_evidence_count: 6,
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => updatedOverview,
    } as Response);

    render(
      <ReadinessWorkspace
        accessToken="tok-a"
        initialOverview={makeOverview()}
        problems={MOCK_PROBLEMS}
      />,
    );

    expect(screen.getByText(/Developing · 3\/4/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Insufficient evidence/i).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("button", { name: /Add approach reflection/i }));

    const combobox = screen.getByRole("combobox");
    fireEvent.focus(combobox);
    expect(screen.getByRole("listbox", { name: "Problems" })).toBeInTheDocument();
    fireEvent.change(combobox, { target: { value: "Two Sum" } });
    fireEvent.keyDown(combobox, { key: "Enter" });

    fireEvent.change(screen.getByLabelText(/Approach & why it fits/i), {
      target: { value: "Hash map avoids quadratic scan because lookups are O(1)." },
    });
    fireEvent.change(screen.getByLabelText(/Time complexity/i), {
      target: { value: "O(n)" },
    });
    fireEvent.change(screen.getByLabelText(/Space complexity/i), {
      target: { value: "O(n)" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save & assess/i }));

    await waitFor(() => {
      expect(screen.getByText(/Explanation assessed/i)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/readiness/assess"),
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("removes JSON export button and enforces typed confirmation on account deletion", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        status: "partial_failure",
        mode: "learning_data_only",
        deleted_tables: ["submissions"],
        failed_steps: ["sync_state:502"],
        auth_deleted: false,
        limitations: ["External LeetCode submissions remain on LeetCode."],
      }),
    } as Response);

    render(<AccountPrivacyPanel accessToken="tok-a" />);

    expect(screen.queryByRole("button", { name: /Export learning history/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Delete account data/i }));
    const confirmBtn = screen.getByRole("button", { name: /Confirm deletion/i });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Type DELETE MY ACCOUNT/i), {
      target: { value: "DELETE MY ACCOUNT" },
    });
    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByText(/Deletion completed with partial errors/i)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("renders extension download stepper, troubleshooting, and encrypted pairing code", async () => {
    getSessionMock.mockResolvedValue({
      data: {
        session: {
          access_token: "acc-123",
          refresh_token: "refresh-secret-token-never-plaintext",
        },
      },
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        id: "pair-1",
        expires_at: "2026-12-17T09:00:00Z",
      }),
    } as Response);

    render(<ExtensionConnectPanel accessToken="acc-123" />);
    const downloadLink = screen.getByRole("link", { name: /Download extension/i });
    expect(downloadLink.getAttribute("href")).toBe("/api/extension/download");
    expect(screen.getByText(/Step 2 — Extract/i)).toBeInTheDocument();
    expect(screen.getByText(/Troubleshooting/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Generate one-time pairing code/i }));

    await waitFor(() => {
      expect(screen.getByText(/One-time pairing code ready/i)).toBeInTheDocument();
    });

    const [, reqInit] = fetchMock.mock.calls[0];
    const sentBody = String(reqInit?.body ?? "");
    expect(sentBody).not.toContain("refresh-secret-token-never-plaintext");
    expect(sentBody).toContain("code_id_hash");
    expect(sentBody).toContain("encrypted_session");
  });
});
