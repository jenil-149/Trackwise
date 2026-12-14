import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const createServerClientMock = vi.fn();

vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => createServerClientMock(...args),
}));

import { GET } from "@/app/api/health/route";
import { config as middlewareConfig, middleware } from "@/middleware";

describe("GET /api/health", () => {
  it("returns HTTP 200 JSON with no-store cache header", async () => {
    const response = GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      status: "ok",
      service: "trackwise-frontend",
    });
  });
});

describe("middleware compatibility for /api/health", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    createServerClientMock.mockReset();
  });

  it("excludes /api/health in matcher and passes through without Supabase auth calls", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");

    const request = new NextRequest("http://localhost:3000/api/health");
    const response = await middleware(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(createServerClientMock).not.toHaveBeenCalled();
    expect(middlewareConfig.matcher[0]).toContain("api/health");
  });
});
