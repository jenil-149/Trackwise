import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "@/lib/api";

describe("apiFetch resilience", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("retries safe GET requests once on transient 502 and recovers cleanly", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("<html>Bad Gateway</html>", {
          status: 502,
          headers: { "content-type": "text/html" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );

    const data = await apiFetch<{ status: string }>("/api/v1/concepts", "tok");
    expect(data).toEqual({ status: "ok" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry POST requests on 502 and surfaces a transient wake-up message", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("<html>Bad Gateway</html>", {
        status: 502,
        headers: { "content-type": "text/html" },
      }),
    );

    await expect(
      apiFetch("/api/v1/me/extension-pairing", "tok", { method: "POST", body: "{}" }),
    ).rejects.toMatchObject({
      name: "Error",
      status: 502,
      isTransient: true,
      message: expect.stringMatching(/waking up or temporarily unavailable/i),
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry 401/404 responses and preserves FastAPI JSON detail", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Not found." }), {
        status: 404,
        headers: { "content-type": "application/json" },
      }),
    );

    await expect(apiFetch("/api/v1/problems/missing", "tok")).rejects.toMatchObject({
      status: 404,
      isTransient: false,
      message: "Not found.",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("throws ApiError(504, isTransient=true) when the request times out", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementationOnce((_input, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });

    let caught: unknown;
    try {
      await apiFetch("/api/v1/workout", "tok", { timeoutMs: 20 });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(504);
    expect((caught as ApiError).isTransient).toBe(true);
  });
});
