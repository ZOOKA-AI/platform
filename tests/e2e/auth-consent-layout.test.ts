import { expect, test } from "@playwright/test";

const screens = [
  { width: 360, height: 740 },
  { width: 390, height: 844 },
  { width: 1366, height: 768 },
];

for (const lang of ["ar", "en"] as const) {
  for (const screen of screens) {
    test(`First visit: ${lang} login and consent stay usable at ${screen.width}px`, async ({
      baseURL,
      context,
      page,
    }) => {
      test.setTimeout(45_000);
      if (!baseURL) {
        throw new Error("The login test requires a local base URL");
      }
      await page.setViewportSize(screen);
      await context.addCookies([
        { name: "zooka_lang", value: lang, url: baseURL },
      ]);
      await page.goto("/login");
      const notice = page.getByRole("dialog", {
        name: lang === "ar" ? "إعدادات ملفات الارتباط" : "Cookie preferences",
      });
      await expect(notice).toBeVisible();
      await expect(notice).toHaveAttribute(
        "dir",
        lang === "ar" ? "rtl" : "ltr"
      );
      const submit = page
        .locator("form")
        .filter({ has: page.locator("#email") })
        .locator('button[type="submit"]');
      await expect(submit).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      // A trial click can scroll the form clear of a fixed banner. Check
      // placement on the untouched page before testing the actual hit area.
      const buttonBox = await submit.boundingBox();
      const noticeBox = await notice.boundingBox();
      if (!(buttonBox && noticeBox)) {
        throw new Error("Missing login or consent bounds");
      }
      expect(noticeBox.y).toBeGreaterThanOrEqual(
        buttonBox.y + buttonBox.height
      );
      expect(noticeBox.x).toBeGreaterThanOrEqual(0);
      expect(noticeBox.x + noticeBox.width).toBeLessThanOrEqual(screen.width);
      await submit.click({ trial: true });
      const storageKey = "zooka-cookie-consent";
      expect(
        await page.evaluate((key) => localStorage.getItem(key), storageKey)
      ).toBeNull();
      const necessary = notice.getByRole("button", {
        name: lang === "ar" ? "الضروري فقط" : "Necessary only",
      });
      await necessary.focus();
      await page.keyboard.press("Enter");
      await expect(notice).toHaveCount(0);
      await page.reload();
      await expect(submit).toBeVisible();
      expect(
        await page.evaluate((key) => localStorage.getItem(key), storageKey)
      ).toBe("rejected");
      await expect(notice).toHaveCount(0);
    });
  }
}

test("The cookie notice remains fixed on the public cookie policy", async ({
  page,
}) => {
  await page.goto("/cookies");
  const notice = page.getByRole("dialog", {
    name: /إعدادات ملفات الارتباط|Cookie preferences/,
  });
  await expect(notice).toHaveCSS("position", "fixed");
  await expect(notice).toBeInViewport();
});
