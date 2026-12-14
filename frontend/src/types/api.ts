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

export interface SyncStateItem {
  provider: string;
  cursor?: string | null;
  status: string;
  last_error?: string | null;
  last_synced_at?: string | null;
  updated_at?: string | null;
}

export type ParseStatus = "parsed" | "partial_syntax_error" | "unsupported_language";
export type Severity = "info" | "warning" | "high";
export type MistakeStatus = "observing" | "open" | "improving" | "resolved" | "reopened";
export type FeedbackTargetType = "analysis" | "finding" | "mistake_pattern";
export type FeedbackLabelValue = "useful" | "incorrect" | "not_applicable";

export interface ParseDiagnostic {
  line: number;
  column: number;
  end_line: number;
  message: string;
  snippet_hint: string;
}

export interface ExtractedFeatures {
  function_count: number;
  max_function_lines: number;
  max_loop_depth: number;
  loop_count: number;
  max_branch_depth: number;
  recursive_functions: string[];
  has_recursion_base_case_guard: boolean | null;
  subscript_access_count: number;
  nested_scan_count: number;
  repeated_call_in_loop_count: number;
  size_subtraction_without_guard_count: number;
  single_letter_non_loop_identifiers: string[];
  comment_lines: number;
  code_lines: number;
}

export interface AnalysisFinding {
  finding_key: string;
  pattern_code: string;
  severity: Severity;
  line_start?: number | null;
  line_end?: number | null;
  observed_evidence: string;
  inferred_risk: string;
  uncertainty_note: string;
  confidence: number;
}

export interface FeedbackLabelItem {
  id: string;
  user_id: string;
  target_type: FeedbackTargetType;
  target_id: string;
  finding_key: string;
  label: FeedbackLabelValue;
  note?: string | null;
  consent_for_eval: boolean;
  created_at: string;
  updated_at: string;
}

export interface DetectedMistake {
  id: string;
  user_id: string;
  pattern_code: string;
  pattern_label?: string | null;
  pattern_category?: string | null;
  pattern_description?: string | null;
  status: MistakeStatus;
  occurrence_count: number;
  distinct_submission_count: number;
  consecutive_clean_count: number;
  first_submission_id: string;
  latest_submission_id: string;
  latest_analysis_id: string;
  evidence_entries: Array<Record<string, unknown>>;
  transition_history: Array<Record<string, unknown>>;
  confidence: number;
  first_detected_at: string;
  last_detected_at: string;
  updated_at: string;
}

export interface MistakeListResponse {
  recurring: DetectedMistake[];
  observing: DetectedMistake[];
  total_recurring: number;
  total_observing: number;
}

export interface SubmissionAnalysis {
  id: string;
  user_id: string;
  submission_id: string;
  problem_id: string;
  language: string;
  analyser_version: string;
  rule_set_version: string;
  code_sha256: string;
  code_bytes: number;
  line_count: number;
  parse_status: ParseStatus;
  parse_errors: ParseDiagnostic[];
  features: ExtractedFeatures;
  findings: AnalysisFinding[];
  limitations: string[];
  confidence: number;
  created_at: string;
  submission_outcome?: SubmissionOutcome | null;
  related_historical_mistakes: DetectedMistake[];
  feedback: FeedbackLabelItem[];
}

export interface SubmissionAnalysisHistory {
  submission: SubmissionResponse;
  latest: SubmissionAnalysis | null;
  history: SubmissionAnalysis[];
  feedback: FeedbackLabelItem[];
}
