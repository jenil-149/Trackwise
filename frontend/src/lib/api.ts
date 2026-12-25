function getApiBase(): string {
  const raw =
    typeof window === "undefined"
      ? (process.env.INTERNAL_API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL)
      : process.env.NEXT_PUBLIC_API_BASE_URL;
  return (raw ?? "http://localhost:8000").replace(/\/$/, "");
}

export class ApiError extends Error {
  status: number;
  errorCode?: string;

  constructor(status: number, message: string, errorCode?: string) {
    super(message);
    this.status = status;
    this.errorCode = errorCode;
  }
}

export async function apiFetch<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${getApiBase()}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    let detail = `Request failed with status ${response.status}`;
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
      // Keep generic fallback error message.
    }
    throw new ApiError(response.status, detail, errorCode);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export function deriveHandleFromCursor(cursor?: string | null): string | null {
  if (!cursor || cursor.startsWith("cursor-")) return null;
  const idx = cursor.indexOf(":");
  return idx > 0 ? cursor.slice(0, idx) : null;
}
