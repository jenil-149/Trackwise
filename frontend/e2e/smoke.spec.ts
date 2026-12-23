import { expect, test } from "@playwright/test";

test.describe("Trackwise public & auth-guard smoke suite", () => {
  test("landing page renders hero code preview with no horizontal overflow", async ({ page }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: /Your coding mistakes should make you better/i }),
    ).toBeVisible();
    await expect(page.getByText(/DP transition bug/i)).toBeVisible();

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
});
