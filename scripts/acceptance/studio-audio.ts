import assert, { strictEqual } from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";

import { studioTestWav } from "../../tests/support/studio-audio";

async function main() {
  const {
    ACCEPT_BASE_URL: baseURL,
    ACCEPT_EMAIL: email,
    ACCEPT_PASSWORD: password,
    ACCEPT_BROWSER = "chromium",
  } = process.env;
  assert(
    baseURL && email && password,
    "Set ACCEPT_BASE_URL, ACCEPT_EMAIL and ACCEPT_PASSWORD for a disposable workspace."
  );
  assert(
    ACCEPT_BROWSER === "chromium" || ACCEPT_BROWSER === "webkit",
    "Use chromium or webkit."
  );
  const browser = await (ACCEPT_BROWSER === "webkit"
    ? webkit
    : chromium
  ).launch();
  try {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    await page.addInitScript(() =>
      localStorage.setItem("zooka-cookie-consent", "rejected")
    );
    await page.goto("/login");
    try {
      await page.locator("#email").fill(email);
      await page.locator("#password").fill(password);
      await page.locator('form:has(#password) button[type="submit"]').click();
      await page.waitForURL((url) => url.pathname !== "/login");
    } catch {
      throw new Error("Could not sign in to the configured test workspace.");
    }
    await page.goto("/workspace/studio");
    const tag = `studio-check-${randomUUID().slice(0, 8)}`;
    const wav = studioTestWav(5 * 1024 * 1024);
    const samples = [
      {
        name: `${tag}.m4a`,
        mimeType: "application/octet-stream",
        buffer: await readFile("acceptance/studio-audio.m4a"),
        canonical: "audio/mp4",
        duration: 2.02,
        endpoint: /^\/api\/studio\/assets$/,
      },
      {
        name: `${tag}.wav`,
        mimeType: "audio/x-wav",
        buffer: wav,
        canonical: "audio/wav",
        duration: (wav.length - 44) / 8000,
        endpoint: /^\/api\/studio\/assets\/[\da-f-]+$/,
      },
    ];
    for (const {
      name,
      mimeType,
      buffer,
      canonical,
      duration,
      endpoint,
    } of samples) {
      await page.getByRole("button", { name: "الصوت", exact: true }).click();
      const [response] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.request().method() === "POST" &&
            endpoint.test(new URL(res.url()).pathname),
          { timeout: 90_000 }
        ),
        page
          .getByLabel("إضافة صوت", { exact: true })
          .setInputFiles({ name, mimeType, buffer }),
      ]);
      assert(response.ok(), `Upload failed: HTTP ${response.status()}`);
      const { asset } = await response.json();
      strictEqual(asset?.status, "ready");
      strictEqual(asset.mimeType, canonical);
      strictEqual(asset.bytes, buffer.length);
      assert(Math.abs(Number(asset.durationSeconds) - duration) < 0.05);
      const player = page.getByLabel(`معاينة ${name}`, { exact: true });
      await player.evaluate((audio: HTMLAudioElement) => audio.play());
      const currentTime = () =>
        player.evaluate((audio: HTMLAudioElement) => audio.currentTime);
      await expect.poll(currentTime).toBeGreaterThan(0.1);
      const seek = duration / 2;
      await player.evaluate((audio: HTMLAudioElement, time) => {
        audio.currentTime = time;
      }, seek);
      await expect.poll(currentTime).toBeGreaterThan(seek + 0.05);
      assert(
        Math.abs(
          (await player.evaluate((audio: HTMLAudioElement) => audio.duration)) -
            duration
        ) < 0.05
      );
      const start = buffer.length - 32;
      const range = await context.request.get(
        `/api/studio/assets/${asset.id}/file`,
        { headers: { range: `bytes=${start}-` } }
      );
      strictEqual(range.status(), 206);
      strictEqual(
        range.headers()["content-range"],
        `bytes ${start}-${buffer.length - 1}/${buffer.length}`
      );
      assert((await range.body()).equals(buffer.subarray(start)));
      await page.getByRole("button", { name: "الفيديو", exact: true }).click();
      const soundtrack = page.getByRole("combobox", {
        name: "الصوت",
        exact: true,
      });
      await expect(soundtrack).toHaveValue(asset.id);
      await expect(player).toBeVisible();
      await soundtrack.selectOption("");
      await expect(player).toHaveCount(0);
      console.log(
        `PASS ${canonical}: ${buffer.length} bytes, playback, seeking, exact 206 and soundtrack selection.`
      );
    }
  } finally {
    await browser.close();
  }
}

main();
