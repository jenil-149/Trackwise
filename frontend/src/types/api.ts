export type ProblemStatus = "New" | "Attempted" | "Solved" | "Mastered";
export type Difficulty = "Easy" | "Medium" | "Hard" | "Unknown";
export type SubmissionOutcome =
  | "Accepted"
  | "Wrong Answer"
  | "Time Limit Exceeded"
  | "Runtime Error"
  | "Compilation Error"
  | "Unknown";

export type IndependenceStatus =
  | "independent"
  | "hint_assisted"
  | "solution_assisted"
  | "external_help";

export type PreferredLanguage = "cpp" | "python" | "typescript" | "java" | "other";

export interface ConceptSummary {
  id: string;
  key: string;
  name: string;
  description?: string | null;
}

export interface ProblemSummary {
  id: string;
  provider: string;
  external_id: string;
  slug: string;
  title: string;
  difficulty: Difficulty;
  external_url?: string | null;
  concepts: ConceptSummary[];
  user_status: ProblemStatus;
}

export interface ProblemDetail extends ProblemSummary {
  metadata: Record<string, unknown>;
  first_attempted_at?: string | null;
  last_attempted_at?: string | null;
  mastered_at?: string | null;
}

export interface ProfileResponse {
  user_id: string;
  display_name: string | null;
  timezone: string;
  daily_workload_limit: number;
  preferred_language: PreferredLanguage;
  created_at: string;
  updated_at: string;
}

export interface SubmissionResponse {
  id: string;
  user_id: string;
  problem_id: string;
  provider: string;
  external_submission_id?: string | null;
  language: string;
  outcome: SubmissionOutcome;
  submitted_at: string;
  ingestion_status: string;
  metadata: Record<string, unknown>;
  created_at: string;
  deduplicated?: boolean;
}

export interface PracticeEventResponse {
  id: string;
  user_id: string;
  problem_id: string;
  submission_id?: string | null;
  independence_status: IndependenceStatus;
  confidence_score: number;
  hints_used_count: number;
  editorial_viewed: boolean;
  solution_viewed: boolean;
  external_help_used: boolean;
  can_explain_approach?: boolean | null;
  can_explain_complexity?: boolean | null;
  can_explain_edge_cases?: boolean | null;
  notes?: string | null;
  created_at: string;
}

export const CONFIDENCE_RUBRIC: Record<number, { label: string; meaning: string }> = {
  1: { label: "1 - Lost", meaning: "Could not identify an approach without full help" },
  2: { label: "2 - Fragile", meaning: "Needed heavy guidance; unsure why edge cases pass" },
  3: { label: "3 - Partial", meaning: "Solved with hints or struggled on state transitions" },
  4: { label: "4 - Solid", meaning: "Solved independently with minor hesitation on complexity" },
  5: { label: "5 - Transferable", meaning: "Independent solve; can explain invariant and edge cases" },
};
