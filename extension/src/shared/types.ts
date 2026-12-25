export const MONACO_BRIDGE_CHANNEL = "trackwise-monaco-bridge";

export type SubmissionOutcomeLabel =
  | "Accepted"
  | "Wrong Answer"
  | "Time Limit Exceeded"
  | "Runtime Error"
  | "Compilation Error"
  | "Unknown";

export interface DetectedSubmissionEvent {
  externalSubmissionId: string;
  problemSlug: string;
  problemTitle?: string;
  outcome: SubmissionOutcomeLabel;
  language: string;
  submittedAt: string;
  runtimeDisplay?: string;
  memoryDisplay?: string;
  source: "leetcode_submit_check" | "leetcode_graphql_latest" | "leetcode_dom_fallback";
}

export interface SubmissionSyncRecord {
  submissionId?: string | null;
  externalSubmissionId: string;
  problemSlug: string;
  outcome: SubmissionOutcomeLabel;
  language: string;
  submittedAt: string;
  deduplicated: boolean;
  syncedAt: string;
}

export interface SubmissionSyncState {
  status: "idle" | "syncing" | "saved" | "duplicate" | "queued" | "auth_required" | "error";
  lastSynced?: SubmissionSyncRecord | null;
  pendingCount: number;
  error?: string | null;
}

export interface PageMetaResult {
  slug: string | null;
  title: string | null;
  url: string | null;
  supported: boolean;
}

export interface EditorExtractResult {
  ok: boolean;
  code: string;
  language: string;
  reason?: string;
}

export interface ExtensionConfig {
  apiBaseUrl: string;
  supabaseUrl: string;
  supabasePublishableKey: string;
}

export interface StoredAuthSession {
  accessToken: string;
  refreshToken: string;
  email: string;
  expiresAt: number; // unix seconds
}

export interface ProblemDetail {
  id: string;
  provider: string;
  external_id: string;
  slug: string;
  title: string;
  difficulty: "Easy" | "Medium" | "Hard" | "Unknown";
  external_url?: string | null;
  concepts: Array<{ id: string; key: string; name: string }>;
  user_status: "New" | "Attempted" | "Solved" | "Mastered";
}

export interface MentorEvidenceItem {
  source_type: string;
  source_id: string;
  label: string;
  excerpt: string;
}

export interface MentorTurnResponse {
  session_id: string;
  message_id: string;
  problem_id: string;
  hint_level: number;
  max_hint_level: number;
  summary: string;
  hint: string;
  evidence: MentorEvidenceItem[];
  uncertainties: string[];
  next_step_question: string;
  solution_revealed: boolean;
  guardrail_flags: {
    leakage_blocked_and_rewritten: boolean;
    sparse_only_retrieval: boolean;
    degraded_fallback: boolean;
    unverified_citations_stripped: boolean;
  };
  model_version: string;
}

export interface AnalysisFinding {
  finding_key: string;
  pattern_code: string;
  severity: "info" | "warning" | "high";
  line_start?: number | null;
  line_end?: number | null;
  observed_evidence: string;
  inferred_risk: string;
  uncertainty_note: string;
  confidence: number;
}

export interface SubmissionAnalysisResponse {
  id: string;
  submission_id: string;
  problem_id: string;
  language: string;
  analyser_version: string;
  code_bytes: number;
  line_count: number;
  parse_status: "parsed" | "partial_syntax_error" | "unsupported_language";
  features: {
    function_count: number;
    max_function_lines: number;
    max_loop_depth: number;
    max_branch_depth: number;
    loop_count?: number;
    recursive_functions?: string[];
    has_recursion_base_case_guard?: boolean | null;
    nested_scan_count?: number;
    repeated_call_in_loop_count?: number;
    size_subtraction_without_guard_count?: number;
  };
  findings: AnalysisFinding[];
  limitations: string[];
  confidence: number;
}

export interface ConversationTurn {
  id: string;
  question: string;
  response: MentorTurnResponse;
  createdAt: string;
}

export interface ProblemSessionSnapshot {
  slug: string;
  sessionId: string | null;
  hintLevel: number;
  turns: ConversationTurn[];
  lastAnalysis: SubmissionAnalysisResponse | null;
  updatedAt: number;
}

export interface ReadinessDimensionFeedback {
  dimension: string;
  label: string;
  status: "insufficient_evidence" | "needs_work" | "developing" | "ready";
  score: number | null;
  strengths: string[];
  gaps: string[];
  recommended_next_action: string;
}

export interface ReadinessOverviewResponse {
  rubric_version: string;
  disclaimer: string;
  ready_count: number;
  developing_count: number;
  needs_work_count: number;
  insufficient_evidence_count: number;
  dimensions: ReadinessDimensionFeedback[];
}
