import { expect, test } from "@playwright/test";

const testEmail = process.env.E2E_TEST_EMAIL ?? "";
const testPassword = process.env.E2E_TEST_PASSWORD ?? "";

test.describe("Trackwise authenticated user journey (dedicated test account)", () => {
  test.skip(
    !testEmail || !testPassword,
    "Set E2E_TEST_EMAIL and E2E_TEST_PASSWORD to run authenticated E2E journeys.",
  );

  test("logs in, loads core workspaces without errors, and logs out cleanly", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/login");
    await page.getByLabel(/Email/i).fill(testEmail);
    await page.getByLabel("Password", { exact: true }).fill(testPassword);
    await page.getByRole("button", { name: /^Sign in$/i }).click();

    await expect(page).toHaveURL(/\/(dashboard|problems)/, { timeout: 20_000 });

    const workspaces: Array<{ path: string; heading: RegExp }> = [
      { path: "/dashboard", heading: /Welcome back/i },
      { path: "/problems", heading: /Problem/i },
      { path: "/workout", heading: /Workout/i },
      { path: "/readiness", heading: /Readiness/i },
      { path: "/mistakes", heading: /Mistake/i },
      { path: "/mentor", heading: /What should we work on\?/i },
    ];

    for (const ws of workspaces) {
      await page.goto(ws.path);
      await expect(page).toHaveURL(new RegExp(ws.path));
      await expect(page.getByRole("heading", { name: ws.heading }).first()).toBeVisible({
        timeout: 15_000,
      });
    }

    // Logout flow (on mobile, Sign out is inside the "More" navigation sheet)
    const moreBtn = page.getByRole("button", { name: /Open navigation menu/i });
    if (await moreBtn.isVisible()) {
      await moreBtn.click();
    }
    const logoutBtn = page.getByRole("button", { name: /Sign out/i }).first();
    await logoutBtn.click();
    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 });

    // Confirm protected route redirects back to /login after logout
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
    expect(pageErrors).toEqual([]);
  });
});
