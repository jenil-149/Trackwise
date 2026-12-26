import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const createServerClientMock = vi.fn();

vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => createServerClientMock(...args),
}));

import { GET } from "@/app/api/health/route";
import { config as proxyConfig, proxy } from "@/proxy";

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

describe("proxy compatibility for /api/health", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    createServerClientMock.mockReset();
  });

  it("excludes /api/health in matcher and passes through without Supabase auth calls", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");

    const request = new NextRequest("http://localhost:3000/api/health");
    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(createServerClientMock).not.toHaveBeenCalled();
    expect(proxyConfig.matcher[0]).toContain("api/health");
    expect(proxyConfig.matcher[0]).toContain("api/extension/download");
  });

  it("skips Supabase auth calls for /api/extension/download, /, and cookieless /login, while redirecting cookieless /dashboard", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");

    const extResp = await proxy(new NextRequest("http://localhost:3000/api/extension/download"));
    expect(extResp.status).toBe(200);

    const homeResp = await proxy(new NextRequest("http://localhost:3000/"));
    expect(homeResp.status).toBe(200);

    const loginResp = await proxy(new NextRequest("http://localhost:3000/login"));
    expect(loginResp.status).toBe(200);

    const dashResp = await proxy(new NextRequest("http://localhost:3000/dashboard"));
    expect(dashResp.status).toBe(307);
    expect(dashResp.headers.get("location")).toBe("http://localhost:3000/login?next=%2Fdashboard");

    expect(createServerClientMock).not.toHaveBeenCalled();
  });

  it("validates sb- auth cookies on /login and /dashboard and preserves refreshed cookies", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");

    // 1. Authenticated user on /login redirects to /dashboard
    createServerClientMock.mockImplementationOnce(() => ({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } } }),
      },
    }));
    const loginReq = new NextRequest("http://localhost:3000/login", {
      headers: { cookie: "sb-example-auth-token=tok" },
    });
    const loginResp = await proxy(loginReq);
    expect(loginResp.status).toBe(307);
    expect(loginResp.headers.get("location")).toBe("http://localhost:3000/dashboard");

    // 2. Expired/invalid cookie on /dashboard redirects to /login?next=%2Fdashboard
    createServerClientMock.mockImplementationOnce(() => ({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      },
    }));
    const badDashReq = new NextRequest("http://localhost:3000/dashboard", {
      headers: { cookie: "sb-example-auth-token=expired" },
    });
    const badDashResp = await proxy(badDashReq);
    expect(badDashResp.status).toBe(307);
    expect(badDashResp.headers.get("location")).toBe("http://localhost:3000/login?next=%2Fdashboard");

    // 3. Valid cookie on /dashboard triggers setAll cookie refresh and passes through
    createServerClientMock.mockImplementationOnce((_url: string, _key: string, opts: {
      cookies: {
        setAll: (cookies: Array<{ name: string; value: string; options?: Record<string, unknown> }>) => void;
      };
    }) => ({
      auth: {
        getUser: vi.fn().mockImplementation(async () => {
          opts.cookies.setAll([
            { name: "sb-example-auth-token", value: "refreshed", options: { path: "/" } },
          ]);
          return { data: { user: { id: "u-1" } } };
        }),
      },
    }));
    const goodDashReq = new NextRequest("http://localhost:3000/dashboard", {
      headers: { cookie: "sb-example-auth-token=old" },
    });
    const goodDashResp = await proxy(goodDashReq);
    expect(goodDashResp.status).toBe(200);
    expect(goodDashResp.cookies.get("sb-example-auth-token")?.value).toBe("refreshed");
    expect(createServerClientMock).toHaveBeenCalledTimes(3);
  });
});
