import { expect, test } from "@playwright/test";

/**
 * Experience 2.0 public surfaces: AI TV, support center, header menu and the
 * layout at the widths the brief lists. No sign-in and no database needed.
 */
const WIDTHS = [360, 390, 430, 768, 1280, 1440, 1920];
const PAGES = ["/", "/tv", "/support", "/social", "/login"];

for (const width of WIDTHS) {
  test(`no horizontal overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 768 ? 800 : 900 });
    for (const path of PAGES) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth + 1
      );
      expect(overflow, `${path} at ${width}px`).toBe(false);
    }
  });
}

test("mobile menu closes on Escape and returns focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const toggle = page.locator("header button[aria-controls]").first();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeFocused();
});

for (const [lang, width] of [
  ["ar", 390],
  ["en", 1440],
] as const) {
  test(`homepage TV lists each video once and follows ${lang} navigation`, async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([
      { name: "zooka_lang", value: lang, url: new URL("/", baseURL).href },
    ]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const track = page.getByTestId("video-stream-track");
    await expect(track).toBeVisible();
    const links = await track
      .getByRole("link", { includeHidden: true })
      .evaluateAll((cards) => cards.map((card) => card.getAttribute("href")));
    expect(links.length).toBeGreaterThan(1);
    expect(new Set(links).size).toBe(links.length);
    const offset = () => track.evaluate((el) => Math.abs(el.scrollLeft));
    await page
      .getByRole("button", {
        name: lang === "ar" ? "الفيديو التالي" : "Next video",
      })
      .click();
    await expect.poll(offset).toBeGreaterThan(1);
    await page
      .getByRole("button", {
        name: lang === "ar" ? "الفيديو السابق" : "Previous video",
      })
      .click();
    await expect.poll(offset).toBe(0);
  });
}

test.describe("homepage TV motion", () => {
  test.use({ hasTouch: true });

  test("respects keyboard pause, touch resume and reduced motion", async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([
      { name: "zooka_lang", value: "en", url: new URL("/", baseURL).href },
    ]);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const track = page.getByTestId("video-stream-track");
    const toggle = page.getByRole("button", {
      name: "Automatic video scrolling",
    });
    await track.scrollIntoViewIfNeeded();
    const offset = () => track.evaluate((el) => Math.abs(el.scrollLeft));
    const drift = () =>
      track.evaluate(async (el) => {
        const before = el.scrollLeft;
        await new Promise((resolve) => setTimeout(resolve, 300));
        return Math.abs(el.scrollLeft - before);
      });
    await expect.poll(offset).toBeGreaterThan(1);
    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.blur();
    expect(await drift()).toBe(0);
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect.poll(drift).toBeGreaterThan(1);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(toggle).toBeHidden();
    expect(await drift()).toBe(0);
  });
});

test("homepage intro keeps a usable fallback when the clip fails", async ({
  page,
}) => {
  const clip = "/videos/brand/zk-intro-1080x1920.mp4";
  await page.route(`**${clip}`, (route) => route.abort());
  await page.goto("/");
  const intro = page
    .locator("figure")
    .filter({ has: page.locator(`a[href="${clip}"]`) });
  await intro.scrollIntoViewIfNeeded();
  await expect(intro.locator("[data-nosnippet]")).toContainText(
    /تعذّر|could not/
  );
  await expect(intro.getByRole("img")).toBeVisible();
  await expect(intro.getByRole("link")).toHaveAttribute("href", clip);
});

test("AI TV plays a brand video with captions and an English cut", async ({
  page,
}) => {
  await page.goto("/tv");
  const player = page.getByTestId("tv-player");
  await expect(player).toBeVisible();
  await expect(player.locator("video track")).toHaveCount(2);
  await player.getByRole("button", { name: "English" }).click();
  await expect(
    player.locator('video source[src$="-en-1920x1080.mp4"]')
  ).toHaveCount(1);
  const played = await page.evaluate(async () => {
    const video = document.querySelector("video");
    if (!video) {
      return 0;
    }
    video.muted = true;
    await video.play();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return video.currentTime;
  });
  expect(played).toBeGreaterThan(0.3);
});

test("support center makes no 24/7 live-support claim", async ({ page }) => {
  await page.goto("/support");
  await expect(page.locator("h1")).toBeVisible();
  const main = page.locator("main");
  await expect(main).toBeVisible();
  await expect(main).not.toContainText(/24\/7 (live )?support available/i, {
    useInnerText: true,
  });
  await expect(
    page.locator('a[href="mailto:info@zooka-ai.com"]').first()
  ).toBeVisible();
});

test("settings hub requires sign-in", async ({ page }) => {
  const response = await page.goto("/settings");
  expect(page.url()).not.toMatch(/\/settings$/);
  expect(response?.ok()).toBe(true);
});
