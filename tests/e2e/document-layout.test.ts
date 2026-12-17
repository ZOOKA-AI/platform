import { expect, test } from "@playwright/test";
import { requiresFixture } from "./acceptance-guard";

const prerequisites = requiresFixture(
  process.env.DOCUMENT_LAYOUT_TEST === "1",
  "Run node scripts/test-document-layout.mjs for the local-only fixture"
);
for (const width of [390, 1280]) {
  for (const dir of ["rtl", "ltr"] as const) {
    test(
      `document minimize/reopen/download ${width} ${dir}`,
      prerequisites,
      async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.route("**/api/document?id=*", (route) =>
          route.fulfill({
            json: [
              {
                id: "33333333-3333-4333-8333-333333333333",
                title: "تقرير اختبار",
                kind: "text",
                content:
                  "# مرحبا\n\n**محتوى المستند محفوظ للاختبار.**\n\n`QA-INLINE-CODE`\n\n```text\nQA-FENCED-CODE\n```",
                createdAt: "2026-12-05T00:00:00Z",
              },
            ],
          })
        );
        await page.route("**/api/auth/session", (route) =>
          route.fulfill({ json: {} })
        );
        await page.goto("/document-layout-check");
        await page.getByTestId("document-fixture-ready").waitFor();
        await page.evaluate((direction) => {
          document.documentElement.dir = direction;
        }, dir);
        await page.getByTestId("generate").click();
        await expect(page.getByTestId("artifact-state")).toContainText("مرحبا");
        await expect(page.getByTestId("artifact")).toHaveCount(0);
        await expect(
          page.getByRole("region", { name: "حالة المستند / Document progress" })
        ).toContainText("محتوى المستند محفوظ للاختبار.");
        await page
          .getByRole("button", { name: "فتح المستند / Open document" })
          .click();
        const close = page.getByTestId("artifact-close-button");
        await expect(close).toBeInViewport();
        await expect(
          page.getByTestId("artifact").locator(".ProseMirror")
        ).toContainText("محتوى المستند محفوظ للاختبار.");
        await expect(
          page.getByTestId("artifact").locator(".ProseMirror strong")
        ).toHaveText("محتوى المستند محفوظ للاختبار.");
        await expect(
          page.getByTestId("artifact").locator(".ProseMirror p > code")
        ).toHaveText("QA-INLINE-CODE");
        await expect(
          page.getByTestId("artifact").locator(".ProseMirror pre > code")
        ).toHaveText("QA-FENCED-CODE");
        if (width === 390) {
          await page.getByTestId("chat-action").click();
          await expect(page.getByTestId("chat-state")).toHaveText("chat works");
        }
        await close.click();
        await expect(page.getByTestId("artifact")).toHaveCount(0);
        await expect(page.getByTestId("artifact-state")).toContainText(
          '"status":"streaming"'
        );
        await page.getByTestId("finish").click();
        await page
          .getByRole("button", { name: "فتح المستند / Open document" })
          .click();
        await expect(
          page.getByTestId("artifact").locator(".ProseMirror")
        ).toContainText("محتوى المستند محفوظ للاختبار.");
        await expect(
          page.getByTestId("artifact").locator(".ProseMirror strong")
        ).toHaveText("محتوى المستند محفوظ للاختبار.");
        await expect(
          page.getByTestId("artifact").locator(".ProseMirror p > code")
        ).toHaveText("QA-INLINE-CODE");
        await expect(
          page.getByTestId("artifact").locator(".ProseMirror pre > code")
        ).toHaveText("QA-FENCED-CODE");
        const download = page.waitForEvent("download");
        await page
          .getByRole("button", { name: "تنزيل / Download", exact: true })
          .click();
        expect((await download).suggestedFilename()).toBe("تقرير-اختبار.md");
        await close.click();
        await expect(page.getByTestId("artifact")).toHaveCount(0);
        await page
          .getByRole("button", { name: "فتح المستند / Open document" })
          .click();
        await expect(page.getByTestId("artifact-state")).toContainText("مرحبا");
        await expect(close).toBeInViewport();
      }
    );
  }
}
