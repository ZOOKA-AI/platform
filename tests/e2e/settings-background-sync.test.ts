import { expect, test } from "@playwright/test";
import { requiresFixture } from "./acceptance-guard";

const email = process.env.ZOOKA_TEST_USER_EMAIL ?? "";
const password = process.env.ZOOKA_TEST_USER_PASSWORD ?? "";

test(
  "the background picker follows the visible scene across two Settings tabs",
  requiresFixture(
    Boolean(email && password) || process.env.ZOOKA_ACCEPTANCE_REQUIRED === "1",
    "requires a regular workspace test account"
  ),
  async ({ page, context, baseURL }) => {
    expect(Boolean(email && password), "workspace test account").toBe(true);
    await context.addCookies([
      { name: "zooka_lang", value: "en", url: new URL("/", baseURL).href },
    ]);
    await context.request.get("/api/auth/csrf");
    await page.goto("/login?callbackUrl=/settings");
    await page
      .getByRole("button", { name: "Necessary only", exact: true })
      .click();
    await page.getByPlaceholder("user@acme.com").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByTestId("bg-scene-none")).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    const otherTab = await context.newPage();
    await otherTab.goto("/settings");
    await expect(otherTab.getByTestId("bg-scene-none")).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    await page.getByTestId("bg-scene-temple").click();
    await expect(otherTab.locator('[data-bg-scene="temple"]')).toBeAttached();
    await expect(otherTab.getByTestId("bg-scene-temple")).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    await otherTab.getByTestId("bg-scene-none").click();
    await expect(page.locator("[data-bg-scene]")).toHaveCount(0);
    await expect(page.getByTestId("bg-scene-none")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  }
);
