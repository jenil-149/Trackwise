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
export type FeedbackTargetType =
  | "analysis"
  | "finding"
  | "mistake_pattern"
  | "recommendation"
  | "llm_feedback";
export type FeedbackLabelValue = "useful" | "incorrect" | "not_applicable";
export type MasteryState =
  | "insufficient_evidence"
  | "weak"
  | "developing"
  | "proficient"
  | "strong";
export type ActionType =
  | "same_problem_recall"
  | "concept_revision"
  | "transfer_practice"
  | "explanation_practice";
export type RecommendationStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "skipped"
  | "deferred"
  | "superseded";
export type LlmFeedbackStatus =
  | "succeeded"
  | "failed"
  | "timeout"
  | "rate_limited"
  | "validation_failed";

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

export interface LlmIssueItem {
  line_start?: number | null;
  line_end?: number | null;
  category: string;
  title: string;
  explanation: string;
  suggestion: string;
}

export interface LlmStructuredFeedback {
  summary: string;
  time_complexity_note: string;
  space_complexity_note: string;
  readability_and_style: string[];
  edge_cases: string[];
  issues: LlmIssueItem[];
  study_next: string;
  advisory_note: string;
}

export interface LlmFeedbackItem {
  id: string;
  user_id: string;
  submission_id: string;
  analysis_id: string;
  code_sha256: string;
  llm_provider: string;
  llm_model_version: string;
  prompt_version: string;
  status: LlmFeedbackStatus;
  feedback?: LlmStructuredFeedback | null;
  error_code?: string | null;
  consent_confirmed: boolean;
  input_tokens?: number | null;
  output_tokens?: number | null;
  latency_ms?: number | null;
  payload_bytes?: number | null;
  correlation_id?: string | null;
  created_at: string;
  cached?: boolean;
}

export interface SubmissionAnalysisHistory {
  submission: SubmissionResponse;
  latest: SubmissionAnalysis | null;
  history: SubmissionAnalysis[];
  feedback: FeedbackLabelItem[];
  llm_feedback?: LlmFeedbackItem[];
  llm_enabled?: boolean;
}

export interface MasteryEvidenceItem {
  id?: string | null;
  problem_id: string;
  concept_id?: string | null;
  source_type: string;
  source_id: string;
  event_at: string;
  signal_kind: string;
  weight: number;
  payload: Record<string, unknown>;
  rule_version: string;
}

export interface ConceptMasterySummary {
  concept_id: string;
  concept_key: string;
  concept_name: string;
  description?: string | null;
  mastery_state: MasteryState;
  confidence?: number | null;
  evidence_count: number;
  verified_evidence_count: number;
  unreflected_accepted_count: number;
  distinct_problem_count: number;
  last_assessed_at?: string | null;
  rule_version: string;
  evidence_summary: Record<string, unknown>;
  mapped_problem_count: number;
  active_mistake_count: number;
}

export interface ConceptMasteryHistoryEntry {
  id: string;
  previous_state?: MasteryState | null;
  new_state: MasteryState;
  reason: string;
  evidence_refs: string[];
  rule_version: string;
  trigger_source_type?: string | null;
  trigger_source_id?: string | null;
  recorded_at: string;
}

export interface LearnerProfileResponse {
  user_id: string;
  insufficient_evidence_count: number;
  weak_count: number;
  developing_count: number;
  proficient_count: number;
  strong_count: number;
  concepts: ConceptMasterySummary[];
  active_mistake_patterns: DetectedMistake[];
  mastered_problem_count: number;
  solved_problem_count: number;
}

export interface ConceptDetailResponse {
  concept: ConceptSummary;
  mastery: ConceptMasterySummary;
  history: ConceptMasteryHistoryEntry[];
  recent_evidence: MasteryEvidenceItem[];
  problems: ProblemSummary[];
  related_mistakes: DetectedMistake[];
}

export interface RecommendationItem {
  id: string;
  user_id: string;
  problem_id?: string | null;
  problem_slug?: string | null;
  problem_title?: string | null;
  problem_difficulty?: Difficulty | null;
  external_url?: string | null;
  concept_id?: string | null;
  concept_key?: string | null;
  concept_name?: string | null;
  action_type: ActionType;
  status: RecommendationStatus;
  priority_tier: number;
  priority_score: number;
  reason: string;
  evidence_refs: string[];
  algorithm_due_at?: string | null;
  scheduled_for_date: string;
  manual_pulled: boolean;
  is_exploratory: boolean;
  started_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkoutResponse {
  daily_workload_limit: number;
  due_today: RecommendationItem[];
  overdue_backlog: RecommendationItem[];
  overdue_count: number;
  due_today_count: number;
  completed_today_count: number;
  remaining_capacity: number;
  empty_state_message?: string | null;
  timezone: string;
}

export interface AnalyticsDailyPoint {
  date: string;
  submissions: number;
  accepted: number;
  reflections: number;
}

export interface AnalyticsResponse {
  window_days: number;
  timezone: string;
  problem_status_counts: Record<string, number>;
  concept_mastery_counts: Record<string, number>;
  mistake_lifecycle_counts: Record<string, number>;
  solve_independence_breakdown: Record<string, number>;
  recommendation_outcomes: Record<string, number>;
  daily_series: AnalyticsDailyPoint[];
}

export type MentorSessionStatus = "active" | "completed" | "abandoned";
export type MentorMessageRole = "user" | "mentor";
export type MentorEvidenceSourceType =
  | "knowledge_chunk"
  | "submission_analysis"
  | "mistake_pattern"
  | "concept_mastery";

export interface MentorEvidenceItem {
  source_type: MentorEvidenceSourceType;
  source_id: string;
  label: string;
  excerpt: string;
}

export interface MentorGuardrailFlags {
  leakage_blocked_and_rewritten: boolean;
  sparse_only_retrieval: boolean;
  degraded_fallback: boolean;
  unverified_citations_stripped: boolean;
}

export interface MentorTurnResponse {
  session_id: string;
  message_id: string;
  problem_id: string;
  submission_id?: string | null;
  hint_level: number;
  max_hint_level: number;
  summary: string;
  hint: string;
  evidence: MentorEvidenceItem[];
  uncertainties: string[];
  next_step_question: string;
  solution_revealed: boolean;
  guardrail_flags: MentorGuardrailFlags;
  model_version: string;
  prompt_version: string;
  latency_ms: number;
  idempotent_replay: boolean;
}

export type MentorSessionType = "hint" | "chat";

export interface MentorSessionResponse {
  id: string;
  user_id: string;
  problem_id: string | null;
  submission_id?: string | null;
  session_type?: MentorSessionType;
  title?: string | null;
  concept_key?: string | null;
  current_hint_level: number;
  status: MentorSessionStatus;
  created_at: string;
  updated_at: string;
}

export interface MentorMessagePayload {
  summary?: string;
  hint?: string;
  answer?: string;
  key_points?: string[];
  follow_up_question?: string;
  evidence?: MentorEvidenceItem[];
  uncertainties?: string[];
  next_step_question?: string;
  solution_revealed?: boolean;
  guardrail_flags?: Partial<MentorGuardrailFlags>;
}

export interface MentorMessageResponse {
  id: string;
  session_id: string;
  user_id: string;
  role: MentorMessageRole;
  hint_level: number | null;
  question_preview?: string | null;
  response_payload: MentorMessagePayload;
  cited_chunk_ids: string[];
  idempotency_key?: string | null;
  model_version?: string | null;
  prompt_version?: string | null;
  latency_ms?: number | null;
  created_at: string;
}

export interface MentorSessionListResponse {
  items: MentorSessionResponse[];
  total: number;
}

export interface KnowledgeChunkResponse {
  id: string;
  user_id?: string | null;
  source_type: "dsa_curated" | "interview_rubric" | "verified_finding" | "aggregated_mistake";
  source_id?: string | null;
  category: string;
  title?: string | null;
  content: string;
  content_hash: string;
  metadata: Record<string, unknown>;
  embedding_model: string;
  embedding_version: string;
  is_verified: boolean;
  created_at: string;
  updated_at: string;
}

export interface MentorSessionDetailResponse {
  session: MentorSessionResponse;
  messages: MentorMessageResponse[];
  citations: KnowledgeChunkResponse[];
}

export type ReadinessDimensionKey =
  | "approach_selection"
  | "correctness_reasoning"
  | "complexity_reasoning"
  | "edge_case_handling"
  | "code_readability"
  | "decomposition"
  | "independence"
  | "communication";

export type ReadinessStatus =
  | "insufficient_evidence"
  | "needs_work"
  | "developing"
  | "ready";

export interface ReadinessDimensionFeedback {
  dimension: ReadinessDimensionKey;
  label: string;
  rubric_description: string;
  status: ReadinessStatus;
  score: number | null;
  evidence_count: number;
  strengths: string[];
  gaps: string[];
  recommended_next_action: string;
  evidence_refs: string[];
}

export interface ReadinessAssessmentRecord {
  id: string;
  user_id: string;
  problem_id?: string | null;
  submission_id?: string | null;
  assessment_scope: "overall" | "problem_explanation";
  source_trigger: "web_explanation" | "extension_explain" | "portfolio_sync" | "recalculation";
  rubric_version: string;
  dimension_scores: Record<string, unknown>;
  explanation_summary: Record<string, unknown>;
  strengths: string[];
  gaps: string[];
  recommended_actions: string[];
  disclaimer: string;
  created_at: string;
  updated_at: string;
}

export interface ReadinessOverviewResponse {
  rubric_version: string;
  disclaimer: string;
  ready_count: number;
  developing_count: number;
  needs_work_count: number;
  insufficient_evidence_count: number;
  dimensions: ReadinessDimensionFeedback[];
  recent_assessments: ReadinessAssessmentRecord[];
  latest_assessment?: ReadinessAssessmentRecord | null;
}

export interface ExtensionPairingCreateResponse {
  id: string;
  expires_at: string;
}

export interface MentorAskHistoryTurn {
  role: MentorMessageRole;
  text: string;
}

export interface MentorAskRequest {
  question: string;
  concept_key?: string | null;
  problem_id?: string | null;
  history?: MentorAskHistoryTurn[];
}

export interface MentorAskResponse {
  session_id?: string | null;
  session_title?: string | null;
  answer: string;
  key_points: string[];
  evidence: MentorEvidenceItem[];
  uncertainties: string[];
  follow_up_question: string;
  guardrail_flags: MentorGuardrailFlags;
  model_version: string;
  prompt_version: string;
  latency_ms: number;
}

export interface AccountDeleteResponse {
  status: "completed" | "partial_failure";
  mode: "full_account" | "learning_data_only";
  deleted_tables: string[];
  failed_steps: string[];
  auth_deleted: boolean;
  limitations: string[];
}
