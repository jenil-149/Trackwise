import { beforeEach, describe, expect, it, vi } from "vitest";

const exchangeCodeForSessionMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      exchangeCodeForSession: exchangeCodeForSessionMock,
    },
  }),
}));

import { GET } from "@/app/auth/callback/route";

describe("GET /auth/callback redirect safety", () => {
  beforeEach(() => {
    exchangeCodeForSessionMock.mockReset();
    exchangeCodeForSessionMock.mockResolvedValue({ error: null });
  });

  it("redirects to /dashboard when next is absent", async () => {
    const response = await GET(new Request("http://localhost:3000/auth/callback?code=valid-code"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/dashboard");
  });

  it.each(["/settings", "/problems/abc-123?difficulty=Easy#notes"])(
    "allows safe relative internal path %s",
    async (nextPath) => {
      const url = new URL("http://localhost:3000/auth/callback");
      url.searchParams.set("code", "valid-code");
      url.searchParams.set("next", nextPath);

      const response = await GET(new Request(url));

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(`http://localhost:3000${nextPath}`);
    },
  );

  it.each([
    "https://evil.com",
    "http://evil.com/login",
    "//evil.com",
    "///evil.com",
    "/\\evil.com",
    " /\\evil.com",
    "/problems\\..\\..\\evil",
    "javascript:alert(1)",
    "problems",
    "",
  ])("rejects unsafe redirect %s and falls back to /dashboard", async (unsafeNext) => {
    const url = new URL("http://localhost:3000/auth/callback");
    url.searchParams.set("code", "valid-code");
    url.searchParams.set("next", unsafeNext);

    const response = await GET(new Request(url));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/dashboard");
  });

  it("redirects to /login when code is missing or exchange fails", async () => {
    const missingCodeResp = await GET(
      new Request("http://localhost:3000/auth/callback?next=/settings"),
    );
    expect(missingCodeResp.status).toBe(307);
    expect(missingCodeResp.headers.get("location")).toBe("http://localhost:3000/login");

    exchangeCodeForSessionMock.mockResolvedValueOnce({ error: new Error("invalid code") });
    const failedResp = await GET(
      new Request("http://localhost:3000/auth/callback?code=bad&next=/settings"),
    );
    expect(failedResp.status).toBe(307);
    expect(failedResp.headers.get("location")).toBe("http://localhost:3000/login");
  });
});
