import { expect, test } from "@playwright/test";

// Local-only fixture assembled by scripts/test-composer.mjs; never shipped.
test.skip(
  process.env.COMPOSER_LAYOUT_TEST !== "1",
  "Run pnpm test:composer for the isolated composer fixture.",
);

test.beforeEach(async ({ page }) => {
  await page.route("**/api/models/availability", (route) => route.fulfill({ json: { unavailable: [] } }));
});

for (const dir of ["rtl", "ltr"])
  for (const [width, height] of [
    [320, 568],
    [360, 640],
    [390, 844],
    [430, 932],
    [390, 360],
    [1280, 800],
  ]) {
    test(`${dir} ${width}x${height}: submit stays reachable`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto(`/composer-layout-check?lang=${dir === "rtl" ? "ar" : "en"}`);
      await expect(page.locator("main")).toHaveAttribute("dir", dir);
      await page.getByTestId("multimodal-input").fill("Composer layout check");
      const button = page.getByTestId("send-button");
      await expect(button).toBeInViewport();
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      if (!box) throw new Error("Submit button has no layout box");
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      const composer = page.getByTestId("chat-composer");
      expect((await composer.boundingBox())?.height).toBeLessThanOrEqual(112);
      await expect(composer.getByTestId("suggested-actions")).toHaveCount(0);
      await expect(page.getByTestId("suggested-actions")).toBeVisible();
      await expect(page.getByTestId("composer-mode-controls").getByTestId("agent-mode-toggle")).toBeVisible();
      await expect(page.getByTestId("composer-mode-controls").getByTestId("composer-model-selector")).toBeVisible();
      await button.click();
      await expect(page.getByTestId("sent")).toHaveText("1");
    });
  }

test("Agent templates stay outside the composer and populate an editable draft", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/composer-layout-check?lang=ar");
  const agent = page.getByTestId("agent-mode-toggle");
  await agent.click();
  await expect(agent).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("chat-composer").getByTestId("agent-presets")).toHaveCount(0);
  await page.getByTestId("agent-preset-research").click();
  await expect(page.getByTestId("multimodal-input")).toHaveValue(/ابحث على الويب/);
  await expect(page.getByTestId("sent")).toHaveText("0");
});

test("Unavailable Agent mode explains access from the compact controls", async ({ page }) => {
  await page.goto("/composer-layout-check?lang=en&plan=free");
  const controls = page.getByTestId("composer-mode-controls");
  await expect(controls.getByTestId("agent-mode-toggle")).toBeDisabled();
  await controls.locator('summary[aria-label="About Agent mode"]').click();
  await expect(controls.getByText("Agent mode requires a Pro or Business plan.")).toBeVisible();
});
