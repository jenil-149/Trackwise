import { normalizeEditorLanguage } from "./problem";
import type { DetectedSubmissionEvent, SubmissionOutcomeLabel } from "./types";

const OUTCOME_BY_CODE: Record<number, SubmissionOutcomeLabel> = {
  10: "Accepted",
  11: "Wrong Answer",
  12: "Wrong Answer", // Memory Limit Exceeded maps safely under backend CHECK constraint
  13: "Wrong Answer", // Output Limit Exceeded
  14: "Time Limit Exceeded",
  15: "Runtime Error",
  16: "Runtime Error", // Internal Error
  20: "Compilation Error",
};

export function normalizeSubmissionOutcome(
  rawMsg?: string | null,
  statusCode?: number | null,
): SubmissionOutcomeLabel {
  if (typeof statusCode === "number" && statusCode in OUTCOME_BY_CODE) {
    return OUTCOME_BY_CODE[statusCode];
  }
  const msg = (rawMsg ?? "").trim().toLowerCase();
  if (!msg) return "Unknown";
  if (msg === "accepted" || msg === "ac") return "Accepted";
  if (
    msg.includes("wrong answer") ||
    msg === "wa" ||
    msg.includes("memory limit") ||
    msg.includes("output limit")
  ) {
    return "Wrong Answer";
  }
  if (msg.includes("time limit") || msg === "tle") return "Time Limit Exceeded";
  if (msg.includes("runtime error") || msg === "re") return "Runtime Error";
  if (msg.includes("compile error") || msg.includes("compilation error") || msg === "ce") {
    return "Compilation Error";
  }
  return "Unknown";
}

const REDACTED_LOG_KEYS = new Set([
  "token",
  "accesstoken",
  "access_token",
  "refreshtoken",
  "refresh_token",
  "authorization",
  "password",
  "code",
  "sourcecode",
  "source_code",
  "raw_code",
  "cookie",
]);

export function redactForDevLog(payload: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (REDACTED_LOG_KEYS.has(k.toLowerCase())) continue;
    clean[k] = v;
  }
  return clean;
}

export type SyncPipelineStage =
  | "extension_initialized"
  | "leetcode_page_detected"
  | "submission_detected"
  | "submission_data_extracted"
  | "backend_request_initiated"
  | "backend_response_received"
  | "submission_saved"
  | "analysis_triggered";

export function logSyncStage(
  stage: SyncPipelineStage,
  details: Record<string, unknown> = {},
): void {
  const safe = redactForDevLog(details);
  if (typeof console !== "undefined" && typeof console.info === "function") {
    console.info(`[Trackwise:${stage}]`, safe);
  }
}

export function extractProblemSlugFromUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl, "https://leetcode.com");
    const m = parsed.pathname.match(/^\/problems\/([a-z0-9-]+)(?:\/|$)/i);
    return m ? m[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

export function extractCheckSubmissionId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl, "https://leetcode.com");
    const m = parsed.pathname.match(/^\/submissions\/detail\/(\d+)\/check\/?$/i);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

export function parseLeetCodeCheckPayload(
  submissionId: string,
  payload: Record<string, unknown>,
  fallbackSlug: string | null,
): DetectedSubmissionEvent | null {
  const state = typeof payload.state === "string" ? payload.state.toUpperCase() : "";
  const statusCode = typeof payload.status_code === "number" ? payload.status_code : null;
  // Ignore polling states before LeetCode finishes judging.
  if (state && state !== "SUCCESS") {
    return null;
  }
  if (!state && statusCode === null) {
    return null;
  }

  const slug =
    (typeof payload.question_slug === "string" && payload.question_slug.trim().toLowerCase()) ||
    (typeof payload.title_slug === "string" && payload.title_slug.trim().toLowerCase()) ||
    fallbackSlug;
  if (!slug) {
    return null;
  }

  const rawLang =
    (typeof payload.pretty_lang === "string" && payload.pretty_lang) ||
    (typeof payload.lang === "string" && payload.lang) ||
    "unknown";

  const rawStatusMsg = typeof payload.status_msg === "string" ? payload.status_msg : null;
  const outcome = normalizeSubmissionOutcome(rawStatusMsg, statusCode);
  const tsRaw = payload.task_finish_time ?? payload.timestamp;
  let submittedAt = new Date().toISOString();
  if (typeof tsRaw === "number" && Number.isFinite(tsRaw) && tsRaw > 0) {
    const ms = tsRaw > 1e12 ? tsRaw : tsRaw * 1000;
    submittedAt = new Date(ms).toISOString();
  }

  return {
    externalSubmissionId: String(payload.submission_id ?? submissionId),
    problemSlug: slug,
    problemTitle:
      typeof payload.question_title === "string" ? payload.question_title : undefined,
    outcome,
    language:
      rawLang === "unknown" ? "unknown" : normalizeEditorLanguage(rawLang),
    submittedAt,
    runtimeDisplay:
      typeof payload.status_runtime === "string" ? payload.status_runtime : undefined,
    memoryDisplay:
      typeof payload.status_memory === "string" ? payload.status_memory : undefined,
    source: "leetcode_submit_check",
  };
}
