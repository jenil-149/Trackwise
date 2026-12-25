import type {
  MentorTurnResponse,
  ProblemDetail,
  ReadinessOverviewResponse,
  SubmissionAnalysisResponse,
} from "../../shared/types";

export class ExtensionApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function apiRequest<T>(
  apiBaseUrl: string,
  path: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 60_000);
  try {
    const resp = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
        ...(init.headers ?? {}),
      },
    });
    if (!resp.ok) {
      let detail =
        resp.status === 502 || resp.status === 503 || resp.status === 504
          ? "Backend is waking up or temporarily unavailable. Please retry in a moment."
          : `Request failed (${resp.status})`;
      try {
        const errBody = (await resp.json()) as {
          detail?: string | { message?: string };
        };
        if (typeof errBody.detail === "string") {
          detail = errBody.detail;
        } else if (errBody.detail && typeof errBody.detail.message === "string") {
          detail = errBody.detail.message;
        }
      } catch {
        // Keep generic message
      }
      throw new ExtensionApiError(resp.status, detail);
    }
    return (await resp.json()) as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ExtensionApiError(408, "Request timed out (backend may be waking up). Please retry in a moment.");
    }
    if (err instanceof TypeError) {
      throw new ExtensionApiError(
        0,
        `Could not reach backend (${apiBaseUrl}). Check connection or Extension Settings.`,
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function resolveProblemBySlug(
  apiBaseUrl: string,
  accessToken: string,
  slug: string,
  title?: string | null,
): Promise<ProblemDetail> {
  return apiRequest<ProblemDetail>(apiBaseUrl, "/api/v1/problems/resolve", accessToken, {
    method: "POST",
    body: JSON.stringify({
      provider: "leetcode",
      problem_slug: slug,
      title: title ?? undefined,
    }),
  });
}

export async function requestMentorHint(
  apiBaseUrl: string,
  accessToken: string,
  params: {
    problemId: string;
    sessionId?: string | null;
    question?: string;
    advanceLevel: boolean;
    startNewSession?: boolean;
  },
): Promise<MentorTurnResponse> {
  return apiRequest<MentorTurnResponse>(apiBaseUrl, "/api/v1/mentor/hint", accessToken, {
    method: "POST",
    body: JSON.stringify({
      problem_id: params.problemId,
      session_id: params.sessionId ?? null,
      question: params.question?.trim() || null,
      advance_level: params.advanceLevel,
      start_new_session: Boolean(params.startNewSession),
      idempotency_key: crypto.randomUUID(),
    }),
  });
}

export async function requestMentorCodeReview(
  apiBaseUrl: string,
  accessToken: string,
  params: {
    problemId: string;
    sessionId?: string | null;
    sourceCode: string;
    language: string;
    outcome?: string;
    question?: string;
    advanceLevel: boolean;
    startNewSession?: boolean;
  },
): Promise<MentorTurnResponse> {
  return apiRequest<MentorTurnResponse>(apiBaseUrl, "/api/v1/mentor/review", accessToken, {
    method: "POST",
    body: JSON.stringify({
      problem_id: params.problemId,
      session_id: params.sessionId ?? null,
      source_code: params.sourceCode,
      language: params.language,
      outcome: params.outcome ?? null,
      question: params.question?.trim() || null,
      consent_confirmed: true,
      advance_level: params.advanceLevel,
      start_new_session: Boolean(params.startNewSession),
      idempotency_key: crypto.randomUUID(),
    }),
  });
}

export async function analyseExtensionCode(
  apiBaseUrl: string,
  accessToken: string,
  params: {
    problemId: string;
    language: string;
    outcome: string;
    sourceCode: string;
    existingSubmissionId?: string | null;
    externalSubmissionId?: string | null;
  },
): Promise<SubmissionAnalysisResponse> {
  let submissionId = params.existingSubmissionId ?? null;
  if (!submissionId) {
    const sub = await apiRequest<{ id: string }>(apiBaseUrl, "/api/v1/submissions", accessToken, {
      method: "POST",
      body: JSON.stringify({
        problem_id: params.problemId,
        provider: "leetcode_extension",
        external_submission_id: params.externalSubmissionId ?? null,
        language: params.language,
        outcome: params.outcome,
      }),
    });
    submissionId = sub.id;
  }
  return apiRequest<SubmissionAnalysisResponse>(
    apiBaseUrl,
    `/api/v1/submissions/${submissionId}/analyse`,
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        language: params.language,
        source_code: params.sourceCode,
      }),
    },
  );
}

export async function submitExtensionExplanation(
  apiBaseUrl: string,
  accessToken: string,
  params: {
    problemId: string;
    approachSummary: string;
    correctnessInvariant: string;
    timeComplexity: string;
    spaceComplexity: string;
    edgeCases: string[];
    communicationNotes: string;
    sourceCode?: string;
    language?: string;
    consentConfirmed?: boolean;
  },
): Promise<ReadinessOverviewResponse> {
  return apiRequest<ReadinessOverviewResponse>(
    apiBaseUrl,
    "/api/v1/readiness/assess",
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        problem_id: params.problemId,
        source_trigger: "extension_explain",
        approach_summary: params.approachSummary || null,
        correctness_invariant: params.correctnessInvariant || null,
        time_complexity: params.timeComplexity || null,
        space_complexity: params.spaceComplexity || null,
        edge_cases: params.edgeCases,
        communication_notes: params.communicationNotes || null,
        source_code: params.sourceCode || null,
        language: params.language ?? "cpp",
        consent_confirmed: Boolean(params.consentConfirmed && params.sourceCode),
      }),
    },
  );
}
