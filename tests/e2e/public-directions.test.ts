import { expect, test } from "@playwright/test";

/**
 * New visitors default to Arabic. The /en entry point sets the language cookie
 * and redirects home, where the real document must render in English and LTR.
 * Wait for page content before checking layout so a streamed fallback cannot pass.
 */

const ARABIC_PAGES = ["/", "/ar", "/login", "/pricing"];

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem("zooka-cookie-consent", "rejected");
    } catch {
      // Storage unavailable: the consent banner stays visible.
    }
  });
});

for (const path of ARABIC_PAGES) {
  test(`${path} answers a visitor in Arabic, right to left`, async ({
    page,
  }) => {
    const response = await page.goto(path, { waitUntil: "domcontentloaded" });
    expect(response?.status(), path).toBeLessThan(400);
    await expect(page.getByRole("main").first()).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    const html = page.locator("html");
    await expect(html).toHaveAttribute("lang", /^ar/);
    await expect(html).toHaveAttribute("dir", "rtl");
  });
}

test("the /en entry redirects home and renders English left to right", async ({
  request,
  page,
}) => {
  const response = await request.get("/en", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(response.headers().location).toMatch(/\/$/);

  await page.goto("/en", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("main").first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
});

test("a mobile viewport does not overflow horizontally on the landing page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("main").first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(2);
});
