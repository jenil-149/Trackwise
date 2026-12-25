function getApiBase(): string {
  const raw =
    typeof window === "undefined"
      ? (process.env.INTERNAL_API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL)
      : process.env.NEXT_PUBLIC_API_BASE_URL;
  return (raw ?? "http://localhost:8000").replace(/\/$/, "");
}

const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const DEFAULT_GET_TIMEOUT_MS = 15_000;
const DEFAULT_MUTATION_TIMEOUT_MS = 35_000;
const GET_RETRY_DELAY_MS = 800;

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
}

export class ApiError extends Error {
  status: number;
  errorCode?: string;
  isTransient: boolean;

  constructor(status: number, message: string, errorCode?: string, isTransient = false) {
    super(message);
    this.status = status;
    this.errorCode = errorCode;
    this.isTransient = isTransient;
  }
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildTimeoutSignal(timeoutMs: number, callerSignal?: AbortSignal | null) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    },
  };
}

export async function apiFetch<T>(
  path: string,
  accessToken: string,
  init: ApiFetchOptions = {},
): Promise<T> {
  const { timeoutMs, signal: callerSignal, ...requestInit } = init;
  const method = (requestInit.method ?? "GET").toUpperCase();
  const isSafeRetryable = method === "GET" || method === "HEAD";
  const effectiveTimeout =
    timeoutMs ?? (isSafeRetryable ? DEFAULT_GET_TIMEOUT_MS : DEFAULT_MUTATION_TIMEOUT_MS);
  const maxAttempts = isSafeRetryable ? 2 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const { signal, didTimeout, cleanup } = buildTimeoutSignal(effectiveTimeout, callerSignal);
    let response: Response;
    try {
      response = await fetch(`${getApiBase()}${path}`, {
        ...requestInit,
        signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
          ...(requestInit.headers ?? {}),
        },
      });
    } catch (err) {
      cleanup();
      if (callerSignal?.aborted) {
        throw err;
      }
      if (didTimeout()) {
        throw new ApiError(
          504,
          "The backend took too long to respond (it may be waking up). Please try again shortly.",
          "backend_timeout",
          true,
        );
      }
      if (isSafeRetryable && attempt + 1 < maxAttempts) {
        await waitMs(GET_RETRY_DELAY_MS);
        continue;
      }
      throw new ApiError(
        0,
        "Could not reach the backend service. Please check your connection and try again.",
        "network_error",
        true,
      );
    } finally {
      cleanup();
    }

    if (!response.ok) {
      const isTransient = TRANSIENT_STATUSES.has(response.status);
      if (isSafeRetryable && isTransient && attempt + 1 < maxAttempts) {
        await waitMs(GET_RETRY_DELAY_MS);
        continue;
      }

      let detail = isTransient
        ? "The backend is waking up or temporarily unavailable. Please wait a moment and try again."
        : `Request failed with status ${response.status}`;
      let errorCode: string | undefined;
      try {
        const body = (await response.json()) as {
          detail?:
            | string
            | { message?: string; error_code?: string }
            | Array<{ msg?: string }>;
        };
        if (typeof body.detail === "string" && body.detail.trim()) {
          detail = body.detail;
        } else if (body.detail && !Array.isArray(body.detail) && typeof body.detail === "object") {
          if (typeof body.detail.message === "string" && body.detail.message.trim()) {
            detail = body.detail.message;
          }
          if (typeof body.detail.error_code === "string") {
            errorCode = body.detail.error_code;
          }
        } else if (Array.isArray(body.detail) && body.detail.length > 0) {
          detail = body.detail
            .map((item) => item.msg ?? "Invalid input")
            .slice(0, 3)
            .join("; ");
        }
      } catch {
        // Non-JSON proxy error page (e.g. Render 502 HTML); keep transient fallback message.
      }
      throw new ApiError(response.status, detail, errorCode, isTransient);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  throw new ApiError(
    503,
    "The backend is temporarily unavailable. Please try again shortly.",
    undefined,
    true,
  );
}

export function deriveHandleFromCursor(cursor?: string | null): string | null {
  if (!cursor || cursor.startsWith("cursor-")) return null;
  const idx = cursor.indexOf(":");
  return idx > 0 ? cursor.slice(0, idx) : null;
}
