import fs from "node:fs";
import path from "node:path";
import { expect, test, type CDPSession, type Page } from "@playwright/test";

const apiBaseUrl = (
  process.env.E2E_API_BASE_URL ??
  process.env.NEXT_PUBLIC_API_BASE_URL ??
  ""
).replace(/\/+$/, "");
const testEmail = process.env.E2E_TEST_EMAIL ?? "";
const testPassword = process.env.E2E_TEST_PASSWORD ?? "";
const sampleCount = Math.min(Math.max(Number(process.env.PERF_SAMPLES ?? "3") || 3, 1), 10);

// Slow-4G preset (DevTools / Lighthouse-aligned: 1.6 Mbps down, 750 kbps up, 150 ms RTT)
const SLOW_4G = {
  offline: false,
  downloadThroughput: (1.6 * 1024 * 1024) / 8,
  uploadThroughput: (750 * 1024) / 8,
  latency: 150,
};

interface PercentileSummary {
  count: number;
  min: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

interface RouteSample {
  ttfbMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  cls: number;
  inpMs: number;
  loadMs: number | null;
  apiTimings: Array<{
    pathname: string;
    status: number;
    durationMs: number;
    serverTiming: string | null;
  }>;
}

interface ApiProbeSample {
  status: number;
  durationMs: number;
  vercelRegion: string | null;
  serverTiming: string | null;
}

interface VitalsWindow {
  __twPerf?: {
    lcpMs: number | null;
    fcpMs: number | null;
    cls: number;
    inpMs: number;
    ttfbMs: number | null;
    loadMs: number | null;
  };
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function summarize(values: number[]): PercentileSummary | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
  return {
    count: sorted.length,
    min: round1(sorted[0]),
    p50: round1(pick(0.5)),
    p95: round1(pick(0.95)),
    p99: round1(pick(0.99)),
    max: round1(sorted[sorted.length - 1]),
  };
}

function sanitizePathname(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    // Never retain query strings, tokens, fragments, or user emails in artifacts.
    return parsed.pathname.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id");
  } catch {
    return "/";
  }
}

function parseVercelExecRegion(header: string | undefined): string | null {
  if (!header) return null;
  // Format: edgePop::execRegion::requestId or edgePop::requestId (edge/prerender)
  const parts = header.split("::");
  if (parts.length >= 3) return `${parts[0]}->${parts[1]}`;
  if (parts.length === 2) return `${parts[0]}->edge`;
  return null;
}

async function installObservers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = {
      lcpMs: null as number | null,
      fcpMs: null as number | null,
      cls: 0,
      inpMs: 0,
      ttfbMs: null as number | null,
      loadMs: null as number | null,
    };
    (window as unknown as { __twPerf: typeof state }).__twPerf = state;

    try {
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        if (entries.length > 0) {
          state.lcpMs = entries[entries.length - 1].startTime;
        }
      }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch {
      // Unsupported entry type
    }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name === "first-contentful-paint") {
            state.fcpMs = entry.startTime;
          }
        }
      }).observe({ type: "paint", buffered: true });
    } catch {
      // Unsupported entry type
    }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
          if (!shift.hadRecentInput && typeof shift.value === "number") {
            state.cls += shift.value;
          }
        }
      }).observe({ type: "layout-shift", buffered: true });
    } catch {
      // Unsupported entry type
    }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration > state.inpMs) {
            state.inpMs = entry.duration;
          }
        }
      }).observe({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
    } catch {
      // Unsupported entry type
    }
  });
}

async function applyThrottling(page: Page, cpuRate: number): Promise<CDPSession | null> {
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.emulateNetworkConditions", SLOW_4G);
    if (cpuRate > 1) {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
    }
    return cdp;
  } catch {
    return null;
  }
}

async function readVitals(page: Page): Promise<Omit<RouteSample, "apiTimings">> {
  return page.evaluate(() => {
    const state = (window as unknown as VitalsWindow).__twPerf;
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const ttfbMs = nav ? nav.responseStart - nav.startTime : state?.ttfbMs ?? null;
    const loadMs = nav && nav.loadEventEnd > 0 ? nav.loadEventEnd - nav.startTime : state?.loadMs ?? null;
    return {
      ttfbMs: ttfbMs !== null ? Math.round(ttfbMs * 10) / 10 : null,
      fcpMs: state?.fcpMs !== null && state?.fcpMs !== undefined ? Math.round(state.fcpMs * 10) / 10 : null,
      lcpMs: state?.lcpMs !== null && state?.lcpMs !== undefined ? Math.round(state.lcpMs * 10) / 10 : null,
      cls: Math.round((state?.cls ?? 0) * 10000) / 10000,
      inpMs: Math.round((state?.inpMs ?? 0) * 10) / 10,
      loadMs: loadMs !== null ? Math.round(loadMs * 10) / 10 : null,
    };
  });
}

function summarizeRouteSamples(samples: RouteSample[]) {
  const numVals = (fn: (s: RouteSample) => number | null) =>
    samples.map(fn).filter((v): v is number => v !== null);
  return {
    samples: samples.length,
    ttfbMs: summarize(numVals((s) => s.ttfbMs)),
    fcpMs: summarize(numVals((s) => s.fcpMs)),
    lcpMs: summarize(numVals((s) => s.lcpMs)),
    cls: summarize(samples.map((s) => s.cls)),
    inpMs: summarize(samples.map((s) => s.inpMs)),
    loadMs: summarize(numVals((s) => s.loadMs)),
    apiCountPerLoad: samples.length > 0 ? round1(samples.reduce((acc, s) => acc + s.apiTimings.length, 0) / samples.length) : 0,
  };
}

function writeReport(projectName: string, payload: Record<string, unknown>): void {
  const outDir = path.join(process.cwd(), "perf-results");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `perf-report-${projectName}.json`);
  let existing: Record<string, unknown> = {};
  if (fs.existsSync(outFile)) {
    try {
      existing = JSON.parse(fs.readFileSync(outFile, "utf-8")) as Record<string, unknown>;
    } catch {
      existing = {};
    }
  }
  const merged = {
    ...existing,
    ...payload,
    generatedAt: new Date().toISOString(),
    project: projectName,
  };
  fs.writeFileSync(outFile, `${JSON.stringify(merged, null, 2)}\n`);
}

test.describe("Trackwise Slow-4G CWV & API Latency Baseline", () => {
  test.setTimeout(180_000);

  test("measures health endpoint latency percentiles and region headers", async ({ request }, testInfo) => {
    const frontendHealth: ApiProbeSample[] = [];
    const backendHealth: ApiProbeSample[] = [];

    for (let i = 0; i < sampleCount; i++) {
      const start = performance.now();
      const res = await request.get("/api/health");
      const durationMs = round1(performance.now() - start);
      expect(res.status()).toBe(200);
      frontendHealth.push({
        status: res.status(),
        durationMs,
        vercelRegion: parseVercelExecRegion(res.headers()["x-vercel-id"]),
        serverTiming: res.headers()["server-timing"] ?? null,
      });
    }

    if (apiBaseUrl) {
      for (let i = 0; i < sampleCount; i++) {
        const start = performance.now();
        const res = await request.get(`${apiBaseUrl}/health`);
        const durationMs = round1(performance.now() - start);
        expect(res.status()).toBe(200);
        backendHealth.push({
          status: res.status(),
          durationMs,
          vercelRegion: null,
          serverTiming: res.headers()["server-timing"] ?? null,
        });
      }
    }

    writeReport(testInfo.project.name, {
      apiProbes: {
        frontendHealth: {
          summary: summarize(frontendHealth.map((s) => s.durationMs)),
          regions: [...new Set(frontendHealth.map((s) => s.vercelRegion).filter(Boolean))],
        },
        backendHealth: apiBaseUrl
          ? {
              summary: summarize(backendHealth.map((s) => s.durationMs)),
              serverTimings: backendHealth.map((s) => s.serverTiming).filter(Boolean),
            }
          : null,
      },
    });
  });

  test("measures public routes under Slow-4G throttling", async ({ page }, testInfo) => {
    const cpuRate = testInfo.project.name.includes("mobile") ? 4 : 1;
    await installObservers(page);
    const cdp = await applyThrottling(page, cpuRate);

    const routeResults: Record<string, ReturnType<typeof summarizeRouteSamples>> = {};
    const publicRoutes: Array<{ path: string; interact?: (p: Page) => Promise<void> }> = [
      {
        path: "/",
        interact: async (p) => {
          const btn = p.getByRole("button", { name: /Replay|Check code/i }).first();
          if (await btn.isVisible()) {
            await btn.click();
          }
        },
      },
      {
        path: "/login",
        interact: async (p) => {
          const tab = p.getByRole("tab", { name: "Create account" });
          if (await tab.isVisible()) {
            await tab.click();
          }
        },
      },
    ];

    try {
      for (const route of publicRoutes) {
        const samples: RouteSample[] = [];
        for (let i = 0; i < sampleCount; i++) {
          const apiTimings: RouteSample["apiTimings"] = [];
          const requestStarts = new WeakMap<object, number>();
          const onReq = (req: { url: () => string }) => {
            if (req.url().includes("/api/")) {
              requestStarts.set(req, performance.now());
            }
          };
          const onRes = (res: { url: () => string; status: () => number; headers: () => Record<string, string>; request: () => object }) => {
            if (res.url().includes("/api/")) {
              const started = requestStarts.get(res.request());
              apiTimings.push({
                pathname: sanitizePathname(res.url()),
                status: res.status(),
                durationMs: started !== undefined ? round1(performance.now() - started) : 0,
                serverTiming: res.headers()["server-timing"] ?? null,
              });
            }
          };
          page.on("request", onReq);
          page.on("response", onRes);

          try {
            await page.goto(route.path, { waitUntil: "load" });
            await page.waitForTimeout(350);
            if (route.interact) {
              await route.interact(page);
              await page.waitForTimeout(150);
            }
            const vitals = await readVitals(page);
            samples.push({ ...vitals, apiTimings });
          } finally {
            page.off("request", onReq);
            page.off("response", onRes);
          }
        }
        routeResults[route.path] = summarizeRouteSamples(samples);
      }
    } finally {
      await cdp?.detach().catch(() => undefined);
    }

    writeReport(testInfo.project.name, {
      throttling: { profile: "slow-4g", cpuRate, samplesPerRoute: sampleCount },
      publicRoutes: routeResults,
    });
  });

  test("measures authenticated routes under Slow-4G throttling when credentials are set", async ({
    page,
  }, testInfo) => {
    test.skip(
      !testEmail || !testPassword,
      "Set E2E_TEST_EMAIL and E2E_TEST_PASSWORD to collect authenticated CWV baselines.",
    );

    const cpuRate = testInfo.project.name.includes("mobile") ? 4 : 1;
    await page.goto("/login");
    await page.getByLabel(/Email/i).fill(testEmail);
    await page.getByLabel("Password", { exact: true }).fill(testPassword);
    await page.getByRole("button", { name: /^Sign in$/i }).click();
    await expect(page).toHaveURL(/\/(dashboard|problems)/, { timeout: 25_000 });

    await installObservers(page);
    const cdp = await applyThrottling(page, cpuRate);

    const authRoutes = ["/dashboard", "/problems", "/workout", "/mentor"];
    const routeResults: Record<string, ReturnType<typeof summarizeRouteSamples>> = {};

    try {
      for (const routePath of authRoutes) {
        const samples: RouteSample[] = [];
        for (let i = 0; i < sampleCount; i++) {
          const apiTimings: RouteSample["apiTimings"] = [];
          const requestStarts = new WeakMap<object, number>();
          const onReq = (req: { url: () => string }) => {
            if (req.url().includes("/api/v1/")) {
              requestStarts.set(req, performance.now());
            }
          };
          const onRes = (res: { url: () => string; status: () => number; headers: () => Record<string, string>; request: () => object }) => {
            if (res.url().includes("/api/v1/")) {
              const started = requestStarts.get(res.request());
              apiTimings.push({
                pathname: sanitizePathname(res.url()),
                status: res.status(),
                durationMs: started !== undefined ? round1(performance.now() - started) : 0,
                serverTiming: res.headers()["server-timing"] ?? null,
              });
            }
          };
          page.on("request", onReq);
          page.on("response", onRes);

          try {
            await page.goto(routePath, { waitUntil: "load" });
            await page.waitForTimeout(400);
            const vitals = await readVitals(page);
            samples.push({ ...vitals, apiTimings });
          } finally {
            page.off("request", onReq);
            page.off("response", onRes);
          }
        }
        routeResults[routePath] = summarizeRouteSamples(samples);
      }
    } finally {
      await cdp?.detach().catch(() => undefined);
    }

    writeReport(testInfo.project.name, {
      authenticatedRoutes: routeResults,
    });
  });
});
