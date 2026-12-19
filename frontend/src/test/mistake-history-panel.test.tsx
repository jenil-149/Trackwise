import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MistakeHistoryPanel } from "@/components/mistake-history-panel";
import type { MistakeListResponse } from "@/types/api";

const SAMPLE_MISTAKES: MistakeListResponse = {
  total_recurring: 1,
  total_observing: 1,
  recurring: [
    {
      id: "m-open",
      user_id: "u-1",
      pattern_code: "off_by_one",
      pattern_label: "Off-by-One Risk",
      pattern_category: "correctness",
      pattern_description: "Loop bounds or inclusive/exclusive range mismatch.",
      status: "open",
      occurrence_count: 2,
      distinct_submission_count: 2,
      consecutive_clean_count: 0,
      first_submission_id: "sub-1",
      latest_submission_id: "sub-2",
      latest_analysis_id: "ana-2",
      evidence_entries: [{ observed_evidence: "Line 4: <= size()" }],
      transition_history: [],
      confidence: 0.78,
      first_detected_at: "2026-12-13T10:00:00Z",
      last_detected_at: "2026-12-14T10:00:00Z",
      updated_at: "2026-12-14T10:00:00Z",
    },
  ],
  observing: [
    {
      id: "m-obs",
      user_id: "u-1",
      pattern_code: "readability_structure",
      pattern_label: "Readability and Decomposition",
      pattern_category: "readability",
      status: "observing",
      occurrence_count: 1,
      distinct_submission_count: 1,
      consecutive_clean_count: 0,
      first_submission_id: "sub-2",
      latest_submission_id: "sub-2",
      latest_analysis_id: "ana-2",
      evidence_entries: [],
      transition_history: [],
      confidence: 0.62,
      first_detected_at: "2026-12-14T10:00:00Z",
      last_detected_at: "2026-12-14T10:00:00Z",
      updated_at: "2026-12-14T10:00:00Z",
    },
  ],
};

describe("MistakeHistoryPanel", () => {
  it("separates recurring patterns from single observing sightings and filters by status", () => {
    render(<MistakeHistoryPanel initialData={SAMPLE_MISTAKES} />);

    expect(screen.getByText("Off-by-One Risk")).toBeInTheDocument();
    expect(screen.queryByText("Readability and Decomposition")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Resolved/i }));
    expect(screen.getByText("No recurring mistake patterns in this state")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show single sightings" }));
    expect(screen.getByText("Readability and Decomposition")).toBeInTheDocument();
  });
});
