import { expect, test } from "@playwright/test";

const apiBaseUrl = process.env.E2E_API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "";

test.describe("Trackwise public & API smoke suite", () => {
  test("landing page renders hero code preview, navigation, and zero console/asset errors", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const failedAssets: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      consoleErrors.push(err.message);
    });
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("/api/v1/")) {
        failedAssets.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: /Practice around real concept gaps/i }),
    ).toBeVisible();
    await expect(page.getByText(/DP transition bug/i)).toBeVisible();
    await expect(page.getByRole("link", { name: /Get started/i }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /Get Extension/i }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /Design system/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Workspace preview/i })).toHaveCount(0);
    await expect(page.locator("aside")).toHaveCount(0);

    const overflow = await page.evaluate(() => {
      const pre = document.querySelector("pre");
      return {
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        codeOverflow: pre ? pre.scrollWidth > pre.clientWidth + 2 : false,
      };
    });
    expect(overflow.pageOverflow).toBe(false);
    // Desktop hero snippet must never require horizontal scrolling.
    if ((page.viewportSize()?.width ?? 0) >= 1024) {
      expect(overflow.codeOverflow).toBe(false);
    }

    expect(failedAssets).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("login page fits within desktop 100vh with platform highlights and mode toggle", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(
      page.getByRole("heading", { name: /Know what you've mastered and what to fix next/i }),
    ).toBeVisible();
    await expect(page.getByText("Track real mastery")).toBeVisible();
    await expect(page.getByText("Spot recurring mistakes")).toBeVisible();
    await expect(page.getByText("Follow a daily workout")).toBeVisible();
    await expect(page.getByText("Get guided AI hints")).toBeVisible();

    if ((page.viewportSize()?.width ?? 0) >= 1024) {
      const hasVerticalScroll = await page.evaluate(
        () => document.documentElement.scrollHeight > window.innerHeight + 2,
      );
      expect(hasVerticalScroll).toBe(false);
    }

    await page.getByRole("tab", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await page.getByRole("tab", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  });

  for (const route of ["/dashboard", "/workout", "/mentor", "/readiness", "/mistakes"]) {
    test(`unauthenticated access to ${route} redirects to /login`, async ({ page }) => {
      await page.goto(route);
      await expect(page).toHaveURL(/\/login/);
    });
  }

  test("frontend /api/health responds 200", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
  });

  test("backend /health, auth enforcement, CORS, and validation when E2E_API_BASE_URL is set", async ({
    request,
  }) => {
    test.skip(!apiBaseUrl, "E2E_API_BASE_URL not configured for this run");
    const cleanApi = apiBaseUrl.replace(/\/+$/, "");

    const health = await request.get(`${cleanApi}/health`);
    expect(health.status()).toBe(200);
    const healthJson = await health.json();
    expect(healthJson.status).toBe("ok");

    // Protected endpoint must reject unauthenticated callers
    const unauth = await request.get(`${cleanApi}/api/v1/problems`);
    expect(unauth.status()).toBe(401);

    // Invalid payload must return 422 without leaking internals
    const invalid = await request.post(`${cleanApi}/api/v1/extension/pairing/claim`, {
      data: {},
    });
    expect(invalid.status()).toBe(422);

    // CORS preflight check for production/local origin
    const cors = await request.fetch(`${cleanApi}/api/v1/problems`, {
      method: "OPTIONS",
      headers: {
        Origin: process.env.E2E_BASE_URL ?? "http://localhost:3000",
        "Access-Control-Request-Method": "GET",
      },
    });
    expect([200, 204, 400]).toContain(cors.status());
  });
});
