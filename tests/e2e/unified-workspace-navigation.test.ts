import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { expect, test } from "@playwright/test";
import { MOBILE_BREAKPOINT } from "@/hooks/use-mobile";
import {
  navigationSections,
  primaryNavigationCenters,
  workspaceCapabilities,
  workspaceNavigationFor,
} from "@/lib/navigation";
import { studioFileResponse } from "@/lib/studio/asset-file";
import { studioTestWav } from "../support/studio-audio";
import { requireAcceptanceCredentials } from "./acceptance-guard";

const email = process.env.ZOOKA_TEST_USER_EMAIL ?? "";
const password = process.env.ZOOKA_TEST_USER_PASSWORD ?? "";
const hasTestAccount = Boolean(email && password);
const PAGE_FAILURE_TEXT =
  /404|This page could not be found|This page couldn['’]t load|Application error|لا يمكن العثور على الصفحة/i;

requireAcceptanceCredentials([
  {
    name: "workspace-user",
    email,
    password,
  },
]);

/** Destinations that redirect on purpose (documented at the source page). */
const KNOWN_REDIRECTS: Record<string, string> = {
  // app/(chat)/workspace/automations/page.tsx forwards to the n8n automation center.
  "/workspace/automations": "/workspace/admin/n8n",
  // app/(chat)/workspace/integrations/page.tsx keeps one implementation at /settings/integrations.
  "/workspace/integrations": "/settings/integrations",
};

/**
 * Opens workspace search from its sidebar button (the keyboard path has its own test).
 * The button re-renders while route data streams in, so Playwright never sees it
 * "stable"; it is visible and enabled, which is what a user needs to press it.
 */
async function openWorkspaceSearch(page: import("@playwright/test").Page) {
  const button = page
    .getByTestId("workspace-navigation-search")
    .filter({ visible: true });
  // cmdk renders the field as role="combobox", so find it by its placeholder.
  const searchBox = page.getByPlaceholder(
    /Search pages and tools|ابحث عن صفحة أو أداة/
  );
  const onScreen = () =>
    button
      .first()
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > 0 && r.left < window.innerWidth;
      })
      .catch(() => false);
  // Search lives in the sidebar. A user whose sidebar is closed opens it first:
  // "More" in the phone bottom bar, the sidebar toggle on a wider screen.
  // A sheet the caller just opened may still be sliding in: give it a moment first.
  const alreadyShown = await expect
    .poll(onScreen, { timeout: 3000 })
    .toBe(true)
    .then(() => true)
    .catch(() => false);
  if (!alreadyShown) {
    const viewport = page.viewportSize();
    if (viewport && viewport.width < MOBILE_BREAKPOINT) {
      await page
        .getByRole("button", { name: /more|المزيد/i })
        .filter({ visible: true })
        .click();
    } else {
      await page
        .getByTestId("sidebar-toggle-button")
        .filter({ visible: true })
        .first()
        .click();
    }
  }
  await expect.poll(onScreen).toBe(true);
  // The sidebar is server-rendered, so the button can be on screen a moment before
  // React attaches its handler. Press again until the dialog answers, as a user would.
  await expect(async () => {
    // A press that landed before hydration did nothing; one that opened the dialog
    // must not be followed by another (it would hit the overlay and close it).
    if (!(await searchBox.isVisible())) {
      await button.first().click({ force: true });
    }
    await expect(searchBox).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
}

async function signIn(page: import("@playwright/test").Page) {
  // Surface client crashes in the log: a red gate once showed only "This page couldn't load".
  page.on("pageerror", (error) =>
    console.log(
      `PAGEERROR ${page.url()} ${error.name}: ${error.message}\n${(error.stack ?? "").split("\n").slice(0, 6).join("\n")}`
    )
  );
  page.on("console", (message) => {
    if (message.type() === "error") {
      console.log(`CONSOLE ${message.text().slice(0, 400)}`);
    }
  });
  // Answer the first-visit consent banner up front (as a returning user would have):
  // on a phone it sits over the lower half of the sign-in form.
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("zooka-cookie-consent", "rejected");
    } catch {
      // Storage unavailable: the banner then stays, and the click below still targets the form.
    }
  });
  await page.goto("/login");
  await page
    .getByPlaceholder(/user@acme\.com/i)
    .filter({ visible: true })
    .fill(email);
  await page
    .getByLabel(/password|كلمة المرور/i)
    .filter({ visible: true })
    .fill(password);
  await page
    .getByRole("button", { name: /sign in|دخول/i })
    .filter({ visible: true })
    .click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 30_000,
  });
  // A redirect alone can land on a global error page. Normal sign-in opens
  // workspace home, so require its real content before testing navigation.
  await expect(page).toHaveURL(/\/workspace\/home(?:\?|$)/);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: /Welcome to Zooka|أهلاً بك في زوكا/,
    })
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole("textbox", { name: /Type your request|اكتب طلبك/ })
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("body")).not.toContainText(PAGE_FAILURE_TEXT);
}

/** Check the rendered, clickable composer rather than a simplified layout fixture. */
async function expectReachableComposer(page: import("@playwright/test").Page) {
  const composer = page.getByTestId("message-composer");
  await expect(composer).toBeInViewport();
  // On a narrow box the voice tools fold behind "More"; open it so every control is checked.
  const more = composer.getByTestId("composer-more-toggle");
  if (
    (await more.isVisible()) &&
    (await more.getAttribute("aria-expanded")) !== "true"
  ) {
    await more.click();
  }
  for (const id of [
    "multimodal-input",
    "agent-mode-toggle",
    "model-selector-trigger",
    "attachments-button",
    "voice-mode-toggle",
    "speak-reply-button",
    "send-button",
  ]) {
    await expect(composer.getByTestId(id)).toBeVisible();
  }
  await expect(async () => {
    const layout = await composer.evaluate((form) => {
      const bounds = form.getBoundingClientRect();
      const controls = [
        ...form.querySelectorAll<HTMLElement>("button, a, textarea"),
      ]
        .map((element) => ({ element, rect: element.getBoundingClientRect() }))
        .filter(
          ({ element, rect }) =>
            rect.width > 0 &&
            rect.height > 0 &&
            getComputedStyle(element).visibility !== "hidden"
        );
      const name = (element: HTMLElement) =>
        element.getAttribute("data-testid") ??
        element.getAttribute("aria-label") ??
        element.tagName;
      const clipped = controls
        .filter(
          ({ rect }) =>
            rect.left < Math.max(0, bounds.left) - 1 ||
            rect.right > Math.min(innerWidth, bounds.right) + 1 ||
            rect.top < Math.max(0, bounds.top) - 1 ||
            rect.bottom > Math.min(innerHeight, bounds.bottom) + 1
        )
        .map(({ element }) => name(element));
      const overlaps: string[] = [];
      for (let i = 0; i < controls.length; i++) {
        for (let j = i + 1; j < controls.length; j++) {
          const a = controls[i];
          const b = controls[j];
          if (a.element.contains(b.element) || b.element.contains(a.element)) {
            continue;
          }
          if (
            Math.min(a.rect.right, b.rect.right) -
              Math.max(a.rect.left, b.rect.left) >
              1 &&
            Math.min(a.rect.bottom, b.rect.bottom) -
              Math.max(a.rect.top, b.rect.top) >
              1
          ) {
            overlaps.push(`${name(a.element)} / ${name(b.element)}`);
          }
        }
      }
      return {
        horizontalOverflow:
          document.documentElement.scrollWidth > innerWidth + 1,
        clipped,
        overlaps,
      };
    });
    expect(layout).toEqual({
      horizontalOverflow: false,
      clipped: [],
      overlaps: [],
    });
  }).toPass({ timeout: 10_000 });
  // A trial click also catches an overlay covering the controls. It does not
  // submit a message, open the file picker, request microphone access or infer.
  await composer
    .getByTestId("send-button")
    .click({ trial: true, timeout: 10_000 });
  await composer
    .getByTestId("model-selector-trigger")
    .click({ trial: true, timeout: 10_000 });
}

const centerDestinations = navigationSections.map((section) => {
  const destination =
    section.id === "chat"
      ? workspaceNavigationFor(false, "member").find(
          (item) => item.id === "chat"
        )
      : workspaceNavigationFor(false, "member").find(
          (item) => item.section === section.id
        );

  if (!destination) {
    throw new Error(`Missing navigation destination for ${section.id} center`);
  }

  return { section, destination };
});

test.describe("workspace navigation browser coverage", () => {
  // When a test fails, write what the browser was actually showing into the log, so a
  // red gate can be read without downloading artifacts.
  test.afterEach(async ({ page }, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) {
      return;
    }
    const text = await page
      .locator("body")
      .allInnerTexts()
      .then(([value]) => value ?? "<no body text>")
      .catch((error: Error) => `<no body text: ${error.message}>`);
    const chrome = await page
      .evaluate(() => ({
        sidebars: document.querySelectorAll('[data-sidebar="sidebar"]').length,
        rail: document.querySelectorAll('[data-testid="sidebar-rail"]').length,
        centers: document.querySelectorAll("[data-center]").length,
        bottomNav: document.querySelectorAll('[data-testid^="mobile-center-"]')
          .length,
        width: window.innerWidth,
      }))
      .catch(() => null);
    console.log(
      `FAILED PAGE ${page.url()} ${JSON.stringify(chrome)}\n${text.replace(/\s+/g, " ").slice(0, 1200)}`
    );
  });

  // biome-ignore lint/suspicious/noSkippedTests: authenticated route checks require workspace credentials.
  test.skip(
    !hasTestAccount,
    "Set ZOOKA_TEST_USER_EMAIL and ZOOKA_TEST_USER_PASSWORD for authenticated navigation coverage."
  );

  for (const lang of ["en", "ar"] as const) {
    test(`project removal confirms, refuses failures and preserves archived evidence (${lang})`, async ({
      page,
      baseURL,
    }) => {
      await signIn(page);
      await page.context().addCookies([
        {
          name: "zooka_lang",
          value: lang,
          url: baseURL ?? "http://localhost:3000",
        },
      ]);
      await page.setViewportSize({ width: 390, height: 844 });
      const origin = baseURL ?? "http://localhost:3000";
      const id = "b8c09c41-0db7-43ad-a9fc-d780ef91a198";
      const name = "CI project confirmation fixture";
      let status = "active";
      let attempts = 0;
      const project = () => ({
        id,
        name,
        summary: null,
        status,
        createdAt: "2026-01-01T00:00:00Z",
      });
      // Intercept ALL project requests: the UI is real, data is synthetic, and
      // no actual project or provider is modified by this test.
      await page.route(`${origin}/api/workspace/projects**`, async (route) => {
        const request = route.request();
        const pathname = new URL(request.url()).pathname;
        if (
          pathname === "/api/workspace/projects" &&
          request.method() === "GET"
        ) {
          await route.fulfill({ json: { projects: [project()] } });
        } else if (
          pathname === `/api/workspace/projects/${id}` &&
          request.method() === "GET"
        ) {
          await route.fulfill({
            json: {
              project: project(),
              agents: [],
              tasks: [],
              executions: [],
              schedules: [],
              documents: [],
            },
          });
        } else if (
          pathname === `/api/workspace/projects/${id}` &&
          request.method() === "DELETE"
        ) {
          attempts++;
          if (attempts === 1) {
            await route.fulfill({
              status: 503,
              json: { error: "unavailable" },
            });
          } else if (attempts === 2) {
            await route.abort("failed");
          } else {
            status = "archived";
            await route.fulfill({
              json: { ok: true, mode: "archived", detail: "preserved" },
            });
          }
        } else {
          await route.fulfill({
            status: 400,
            json: { error: "unexpected_fixture_request" },
          });
        }
      });
      await page.goto("/workspace/projects");
      const row = page.getByRole("listitem").filter({ hasText: name });
      await expect(row).toBeVisible();
      await row.getByRole("button", { name: new RegExp(name) }).click();
      const trigger = row.getByRole("button", {
        name: lang === "ar" ? "إزالة" : "Remove",
        exact: true,
      });
      await trigger.click();
      let dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute(
        "dir",
        lang === "ar" ? "rtl" : "ltr"
      );
      await dialog
        .getByRole("button", {
          name: lang === "ar" ? "إلغاء" : "Cancel",
          exact: true,
        })
        .click();
      await expect(dialog).not.toBeVisible();
      expect(attempts).toBe(0);
      for (let i = 1; i <= 3; i++) {
        await trigger.click();
        dialog = page.getByRole("alertdialog");
        await dialog
          .getByRole("button", {
            name: lang === "ar" ? "إزالة المشروع" : "Remove project",
            exact: true,
          })
          .click();
        await expect.poll(() => attempts).toBe(i);
        await expect(trigger).toBeEnabled();
        await expect(row).toBeVisible();
        if (i < 3) {
          await expect(
            page.getByText(
              lang === "ar"
                ? "تعذّر تأكيد إزالة المشروع. تحقق من حالته وحاول مجددًا."
                : "Could not confirm project removal. Check its status and retry.",
              { exact: true }
            )
          ).toBeVisible();
        }
      }
      await expect(row).toContainText("archived");
      await expect(
        page.getByText(
          lang === "ar"
            ? "تمت أرشفة المشروع والاحتفاظ بسجل التنفيذ."
            : "Project archived; execution history preserved.",
          { exact: true }
        )
      ).toBeVisible();
      expect(attempts).toBe(3);
    });
  }

  for (const lang of ["ar", "en"] as const) {
    test(`settings controls persist on mobile and desktop (${lang})`, async ({
      page,
      context,
      baseURL,
    }, testInfo) => {
      testInfo.skip(
        process.env.ZOOKA_ACCEPTANCE_REQUIRED !== "1",
        "Disposable CI account required"
      );
      test.setTimeout(150_000);
      const ar = lang === "ar";
      await context.addCookies([
        {
          name: "zooka_lang",
          value: lang,
          url: baseURL ?? "http://localhost:3000",
        },
      ]);
      await signIn(page);
      await page.goto("/settings");
      // Streamed HTML may also contain a hidden pending tree during hydration.
      const card = (id: string) =>
        page.locator(`main li#${id}`).filter({ visible: true });
      const name = card("profile").getByRole("textbox");
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const value = ar ? `اختبار ${width}` : `Test ${width}`;
        await name.fill(value);
        await card("profile")
          .getByRole("button", { name: ar ? "حفظ" : "Save", exact: true })
          .click();
        await expect(card("profile").getByRole("status")).toHaveText(
          ar ? "تم الحفظ" : "Saved"
        );
        await page.reload();
        await expect(name).toHaveValue(value);
        await expect(card("security")).toContainText(
          ar ? "آخر عمليات تسجيل الدخول" : "Recent sign-ins"
        );
        await expect(card("developer")).toContainText(
          "/api/webhooks/workspace"
        );
        for (const section of ["notifications", "privacy"]) {
          const off = card(section).getByRole("button", {
            name: ar ? "إيقاف" : "Disable",
            exact: true,
          });
          await off.click();
          await expect(off).toHaveAttribute("aria-pressed", "true");
        }
        await expect(card("data").locator("a[download]")).toHaveAttribute(
          "href",
          "/api/account/export"
        );
        for (const id of [
          "profile",
          "security",
          "developer",
          "notifications",
          "privacy",
          "data",
        ]) {
          const section = card(id);
          await expect(section).toHaveCount(1);
          await expect(section).toBeVisible();
          expect(
            await section.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
          ).toBe(true);
        }
      }
      await card("profile")
        .getByRole("button", {
          name: ar ? "استعادة الافتراضي" : "Reset",
          exact: true,
        })
        .click();
      await expect(name).toHaveValue("");
    });
  }

  test("ordinary CI workspace owner receives real admin refusals", async ({
    page,
    browser,
  }, testInfo) => {
    // This account is created by the Gate on disposable PostgreSQL and has no
    // platform grant. Never assume a manually supplied owner is an ordinary user.
    testInfo.skip(
      process.env.ZOOKA_ACCEPTANCE_REQUIRED !== "1",
      "Disposable CI account required"
    );
    await signIn(page);
    for (const path of ["/admin", "/admin/users"]) {
      const response = await page.goto(path);
      expect(response?.status()).toBe(403);
      await expect(page.locator("body")).toContainText(
        "platform administrators only"
      );
    }
    for (const path of ["/api/admin/overview", "/api/admin/users"]) {
      const response = await page.request.get(path);
      expect(response.status()).toBe(403);
      expect(await response.json()).toMatchObject({ error: "forbidden" });
    }
    const anonymous = await browser.newContext();
    try {
      for (const path of ["/api/admin/overview", "/api/admin/users"]) {
        const response = await anonymous.request.get(path, {
          headers: { accept: "application/json" },
          maxRedirects: 0,
        });
        expect(response.status()).toBe(401);
      }
    } finally {
      await anonymous.close();
    }
  });

  test("mobile Studio previews an added track and carries it into video until removed", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    const wav = studioTestWav();
    const track = {
      id: crypto.randomUUID(),
      label: "تجربة.wav",
      kind: "audio",
      bytes: wav.length,
      durationSeconds: "1.000",
      status: "ready",
    };
    const image = {
      id: crypto.randomUUID(),
      label: "مشهد",
      kind: "image",
      width: 1,
      height: 1,
      status: "ready",
      bytes: 100,
    };
    const storagePath = testInfo.outputPath("studio.wav");
    await mkdir(dirname(storagePath), { recursive: true });
    await writeFile(storagePath, wav);
    let received: Buffer | null = null;
    // UI contract only: real media bytes, no Blob credential or render worker in the gate.
    await page.route("**/api/studio/assets", async (route) => {
      if (route.request().method() === "POST") {
        received = route.request().postDataBuffer();
        await route.fulfill({ status: 201, json: { asset: track } });
      } else {
        // A page of newer assets may no longer include the just-selected track.
        await route.fulfill({
          json: {
            assets: [image],
            usage: { assets: received ? 2 : 1, bytes: wav.length },
          },
        });
      }
    });
    await page.route(`**/api/studio/assets/${track.id}/file`, async (route) => {
      const response = await studioFileResponse(
        { ...track, storagePath, mimeType: "audio/wav" },
        new Request(route.request().url(), {
          headers: route.request().headers(),
        })
      );
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
    });
    await page.route("**/api/studio/providers", (route) =>
      route.fulfill({
        json: { providers: [{ provider: "local-ffmpeg", ready: true }] },
      })
    );
    await page.route("**/api/studio/render", (route) =>
      route.fulfill({ status: 409, json: { error: "engine_missing" } })
    );
    await page.goto("/workspace/studio");
    await page.getByRole("button", { name: "الصوت", exact: true }).click();
    await page.getByLabel("إضافة صوت", { exact: true }).setInputFiles({
      name: track.label,
      mimeType: "audio/x-wav",
      buffer: wav,
    });
    const preview = page.getByLabel(`معاينة ${track.label}`, { exact: true });
    await expect(preview).toBeVisible();
    expect(received).not.toBeNull();
    expect(Buffer.from(received ?? []).includes(wav)).toBe(true);
    await preview.evaluate(async (audio: HTMLAudioElement) => {
      await audio.play();
    });
    await expect
      .poll(() =>
        preview.evaluate((audio: HTMLAudioElement) => audio.currentTime)
      )
      .toBeGreaterThan(0.1);
    await preview.evaluate((audio: HTMLAudioElement) => {
      audio.currentTime = 0.5;
    });
    await expect
      .poll(() =>
        preview.evaluate((audio: HTMLAudioElement) => audio.currentTime)
      )
      .toBeGreaterThan(0.55);
    await page.getByRole("button", { name: "الفيديو", exact: true }).click();
    const soundtrack = page.getByRole("combobox", {
      name: "الصوت",
      exact: true,
    });
    await expect(soundtrack).toHaveValue(track.id);
    await expect(preview).toBeVisible();
    const render = page.getByRole("button", { name: /أنتج الفيديو/ });
    for (const id of [track.id, null]) {
      if (!id) {
        await soundtrack.selectOption("");
        await expect(preview).toHaveCount(0);
      }
      const sent = page.waitForRequest(
        (req) =>
          req.url().endsWith("/api/studio/render") && req.method() === "POST"
      );
      await render.click();
      expect((await sent).postDataJSON().audioAssetId).toBe(id);
    }
  });
  for (const lang of ["ar", "en"] as const) {
    test(`authenticated composer grows, shrinks and keeps controls reachable (${lang})`, async ({
      page,
      context,
      baseURL,
    }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await context.addCookies([
        {
          name: "zooka_lang",
          value: lang,
          url: baseURL ?? "http://localhost:3000",
        },
        {
          name: "sidebar_state",
          value: "false",
          url: baseURL ?? "http://localhost:3000",
        },
      ]);
      await signIn(page);
      const chatSubmissions: string[] = [];
      const pageErrors: string[] = [];
      page.on("request", (request) => {
        if (
          request.method() === "POST" &&
          new URL(request.url()).pathname === "/api/chat"
        ) {
          chatSubmissions.push("unexpected chat submission");
        }
      });
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await page.goto("/");
      await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        lang === "ar" ? "rtl" : "ltr"
      );
      const input = page.getByTestId("multimodal-input");
      const send = page.getByTestId("send-button");
      // While the signed-in page streams in, a hidden composer can briefly
      // coexist with its replacement. Wait for the visible field, then require
      // the old copy to be gone before making any strict, single-element calls.
      await expect(input.filter({ visible: true })).toHaveCount(1);
      await expect(input).toHaveCount(1);
      await expect(input).toBeVisible();

      const agentToggle = page.getByTestId("agent-mode-toggle");
      if (await agentToggle.isEnabled()) {
        if ((await agentToggle.getAttribute("aria-pressed")) !== "true") {
          await agentToggle.click();
        }
        const templates = page.getByTestId("agent-presets");
        await expect(templates).not.toHaveAttribute("open");
        await templates.locator("summary").click();
        await templates.getByRole("button").first().click();
        await expect(input).not.toHaveValue("");
        await expect(input).toBeFocused();
        await expect(templates).not.toHaveAttribute("open");
        await expect(send).toBeEnabled();
        expect(chatSubmissions).toEqual([]);
      } else {
        // Gate creates a normal Free account. Do not grant it a paid plan just
        // to turn an unavailable Agent-template check into a claimed pass.
        await expect(agentToggle).toBeDisabled();
        await expect(page.getByTestId("agent-presets")).toHaveCount(0);
        testInfo.annotations.push({
          type: "coverage-limit",
          description:
            "The authenticated account cannot enable Agent mode; paid-plan template selection is not exercised.",
        });
      }

      const shortDraft = lang === "ar" ? "مهمة اختبار" : "Test task";
      const longDraft = Array.from({ length: 30 }, (_, index) =>
        lang === "ar"
          ? `${index + 1}. راجع وصف المهمة واحفظ التفاصيل ثم أعد فتح المستند للتأكد من بقاء النص والتنسيق.`
          : `${index + 1}. Review the task, preserve its details, then reopen the document to verify the text and formatting.`
      ).join("\n");
      for (const viewport of [
        { width: 320, height: 568 },
        { width: 390, height: 844 },
        { width: 768, height: 1024 },
        { width: 1280, height: 800 },
      ]) {
        await test.step(`${viewport.width} × ${viewport.height}`, async () => {
          await page.setViewportSize(viewport);
          await input.fill("");
          await expect(send).toBeDisabled();
          const compactHeight = await input.evaluate(
            (element) => element.getBoundingClientRect().height
          );
          await input.fill(longDraft);
          await expect(input).toHaveValue(longDraft);
          await expect(send).toBeEnabled();
          await expect
            .poll(() =>
              input.evaluate(
                (element) => element.getBoundingClientRect().height
              )
            )
            .toBeGreaterThan(compactHeight + 20);
          const expandedHeight = await input.evaluate(
            (element) => element.getBoundingClientRect().height
          );
          expect(expandedHeight).toBeLessThan(viewport.height / 2);
          await expect
            .poll(() =>
              input.evaluate(
                (element) => element.scrollHeight > element.clientHeight
              )
            )
            .toBe(true);
          await input.press("Control+End");
          await expect
            .poll(() => input.evaluate((element) => element.scrollTop))
            .toBeGreaterThan(0);
          await expectReachableComposer(page);

          await input.fill(shortDraft);
          await expect
            .poll(() =>
              input.evaluate(
                (element) => element.getBoundingClientRect().height
              )
            )
            .toBeLessThan(expandedHeight);
          await input.press("End");
          await input.press("Shift+Enter");
          await expect(input).toHaveValue(`${shortDraft}\n`);
          await expectReachableComposer(page);
          await input.fill("");
          await expect(send).toBeDisabled();
          await expect
            .poll(() =>
              input.evaluate(
                (element) => element.getBoundingClientRect().height
              )
            )
            .toBeLessThanOrEqual(compactHeight + 1);
          expect(chatSubmissions).toEqual([]);
        });
      }
      await expect(page.locator("body")).not.toContainText(PAGE_FAILURE_TEXT);
      expect(pageErrors).toEqual([]);
      expect(chatSubmissions).toEqual([]);
    });
  }

  for (const viewport of [
    { name: "desktop", width: 1440, height: 1000 },
    { name: "mobile", width: 390, height: 844 },
    { name: "tablet", width: 884, height: 844 },
  ]) {
    for (const lang of ["en", "ar"] as const) {
      test(`${viewport.name} navigation opens one destination in every center (${lang})`, async ({
        page,
        context,
        baseURL,
      }) => {
        await page.setViewportSize({
          width: viewport.width,
          height: viewport.height,
        });
        const origin = baseURL ?? "http://localhost:3000";
        await context.addCookies([
          { name: "zooka_lang", value: lang, url: origin },
          { name: "sidebar_state", value: "true", url: origin },
        ]);
        await signIn(page);

        const isMobile = viewport.width < MOBILE_BREAKPOINT;
        const direction = lang === "ar" ? "rtl" : "ltr";
        const pageErrors: string[] = [];
        page.on("pageerror", (error) => pageErrors.push(error.message));

        if (isMobile) {
          await page.goto("/workspace/home");
          const primaryCenters = primaryNavigationCenters(false, "member");
          for (const center of primaryCenters) {
            const link = page
              .getByTestId(`mobile-center-${center.id}`)
              .filter({ visible: true });
            await expect(link).toBeVisible();
            await expect(link).toHaveAttribute("href", center.href);
            await expect(link).toContainText(
              lang === "ar" ? center.labelAr : center.labelEn
            );
          }
        }

        for (const { section, destination } of centerDestinations) {
          await page.goto("/workspace/home");
          if (isMobile) {
            const primary = primaryNavigationCenters(false, "member").some(
              (center) => center.id === section.id
            );
            if (primary) {
              await page
                .getByTestId(`mobile-center-${section.id}`)
                .filter({ visible: true })
                .click();
            } else {
              await page
                .getByRole("button", { name: /more|المزيد/i })
                .filter({ visible: true })
                .click();
              // The sidebar exists twice in the DOM (desktop rail + mobile sheet); use the one on screen.
              const centerGroup = page
                .locator(
                  `[data-sidebar="sidebar"] [data-center="${section.id}"]`
                )
                .filter({ visible: true });
              const trigger = centerGroup
                .getByRole("button")
                .filter({ visible: true })
                .first();
              if ((await trigger.getAttribute("data-state")) !== "open") {
                await trigger.click();
              }
              await centerGroup
                .locator(`a[href="${destination.href}"]`)
                .filter({ visible: true })
                .click();
            }
          } else {
            const centerGroup = page
              .locator(`[data-sidebar="sidebar"] [data-center="${section.id}"]`)
              .filter({ visible: true });
            const trigger = centerGroup
              .getByRole("button")
              .filter({ visible: true })
              .first();
            if ((await trigger.getAttribute("data-state")) !== "open") {
              await trigger.click();
            }
            await centerGroup
              .locator(`a[href="${destination.href}"]`)
              .filter({ visible: true })
              .click();
          }

          await expect
            .poll(() => new URL(page.url()).pathname)
            .toBe(
              KNOWN_REDIRECTS[destination.href] ??
                destination.href.split(/[?#]/, 1)[0]
            );
          await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
          await expect(page.locator("body")).not.toContainText(
            PAGE_FAILURE_TEXT
          );
          await expect(page.locator("html")).toHaveAttribute("dir", direction);
        }

        expect(pageErrors).toEqual([]);
      });
    }
  }

  test("desktop capability grid opens every primary destination without a 404", async ({
    page,
    context,
    baseURL,
  }) => {
    test.setTimeout(600_000);
    await context.addCookies([
      {
        name: "zooka_lang",
        value: "en",
        url: baseURL ?? "http://localhost:3000",
      },
    ]);
    await signIn(page);
    await page.setViewportSize({ width: 1440, height: 1000 });

    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    for (const capability of workspaceCapabilities) {
      await page.goto("/");
      const link = page
        .getByRole("navigation", { name: "Workspace capabilities" })
        .locator(`a[href="${capability.href}"]`)
        .filter({ visible: true });
      await expect(link).toBeVisible();
      await link.scrollIntoViewIfNeeded();
      await link.click();
      await expect
        .poll(() => new URL(page.url()).pathname)
        .toBe(KNOWN_REDIRECTS[capability.href] ?? capability.href);
      await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
      await expect(page.locator("body")).not.toContainText(PAGE_FAILURE_TEXT);
      await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    }
    expect(pageErrors).toEqual([]);

    await page.goto("/workspace/home");
    await openWorkspaceSearch(page);
    await expect(page.getByRole("dialog")).toHaveAttribute("dir", "ltr");
    await page
      .getByPlaceholder("Search pages and tools...")
      .fill("Notifications");
    const notifications = page.locator(
      '[data-testid="workspace-navigation-result"][data-href="/settings#notifications"]'
    );
    await expect(notifications).toBeVisible();
    await expect(notifications).toContainText("Chat tab");
    await notifications.click();
    await expect(page).toHaveURL(/\/settings#notifications$/);
    const prefs = page.locator("#notifications");
    const enable = prefs.getByRole("button", { name: "Enable", exact: true });
    const disable = prefs.getByRole("button", { name: "Disable", exact: true });
    await enable.click();
    await expect(enable).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(enable).toHaveAttribute("aria-pressed", "true");
    await disable.click();
    await expect(disable).toHaveAttribute("aria-pressed", "true");
    await expect(enable).toHaveAttribute("aria-pressed", "false");

    await page.goto("/workspace/home");
    await openWorkspaceSearch(page);
    await page
      .getByPlaceholder("Search pages and tools...")
      .fill("Studio console");
    const workspaceStudio = page.locator(
      '[data-testid="workspace-navigation-result"][data-href="/workspace/studio"]'
    );
    await expect(workspaceStudio).toBeVisible();
    await workspaceStudio.click();
    await expect(page).toHaveURL(/\/workspace\/studio$/);
  });

  test("the marketing footer stays on the public site, not inside the app", async ({
    page,
    context,
    baseURL,
    browser,
  }) => {
    const origin = baseURL ?? "http://localhost:3000";
    await context.addCookies([
      { name: "zooka_lang", value: "en", url: origin },
    ]);
    await signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const path of [
      "/",
      "/workspace/home",
      "/workspace/agents",
      "/settings",
    ]) {
      await page.goto(path);
      await expect(
        page
          .getByTestId("workspace-navigation-search")
          .filter({ visible: true })
          .first()
      ).toBeVisible();
      await expect(
        page.locator("[data-site-footer]").filter({ visible: true }),
        `${path} shows no marketing footer`
      ).toHaveCount(0);
      await expect(page.getByTestId("home-site-section")).toHaveCount(0);
    }
    // Legal pages remain one click away inside the app.
    await page.goto("/settings");
    for (const href of ["/privacy", "/terms", "/refund", "/cookies"]) {
      await expect(
        page.locator(`a[href="${href}"]`).filter({ visible: true }).first()
      ).toBeVisible();
    }

    // A visitor who is not signed in still gets the footer on public pages.
    const visitor = await browser.newContext({ baseURL: origin });
    const publicPage = await visitor.newPage();
    await publicPage.goto("/privacy");
    await expect(
      publicPage.locator('[data-site-footer="global"]').first()
    ).toBeVisible();
    await visitor.close();
  });

  test("Ctrl+K inside the app opens workspace search, not a second palette", async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = baseURL ?? "http://localhost:3000";
    await context.addCookies([
      { name: "zooka_lang", value: "en", url: origin },
    ]);
    await signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/workspace/home");
    await expect(
      page
        .getByTestId("workspace-navigation-search")
        .filter({ visible: true })
        .first()
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open tunnel console" })
    ).toHaveCount(0);
    const searchBox = page.getByPlaceholder("Search pages and tools...");
    await expect(async () => {
      if (!(await searchBox.isVisible())) {
        await page.keyboard.press("Control+k");
      }
      await expect(searchBox).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByPlaceholder(/hidden tunnels/)).toHaveCount(0);
  });

  for (const lang of ["en", "ar"] as const) {
    test(`collapsed desktop sidebar is an icon rail that keeps every center reachable (${lang})`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = baseURL ?? "http://localhost:3000";
      await context.addCookies([
        { name: "zooka_lang", value: lang, url: origin },
      ]);
      await signIn(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/workspace/home");

      // Collapse from the expanded sidebar's own button.
      const collapse = page
        .getByTestId("sidebar-collapse")
        .filter({ visible: true });
      await expect(async () => {
        if (await collapse.isVisible()) {
          await collapse.click();
        }
        await expect(page.getByTestId("sidebar-rail")).toBeAttached({
          timeout: 2000,
        });
      }).toPass({ timeout: 30_000 });

      // Every center is an icon fully inside the viewport, whatever the direction.
      const centers = page
        .locator("[data-rail-center]")
        .filter({ visible: true });
      await expect(centers.first()).toBeVisible();
      const boxes = await centers.evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return {
            id: el.getAttribute("data-rail-center"),
            left: r.left,
            right: r.right,
          };
        })
      );
      expect(boxes.length).toBeGreaterThanOrEqual(8);
      for (const box of boxes) {
        expect(box.left, `${box.id} starts on screen`).toBeGreaterThanOrEqual(
          0
        );
        expect(box.right, `${box.id} ends on screen`).toBeLessThanOrEqual(1440);
      }

      // The state survives a reload (cookie), and the rail still navigates.
      await page.reload();
      await expect(page.getByTestId("sidebar-rail").first()).toBeAttached();
      const agents = page
        .locator('[data-rail-center="agents"]')
        .filter({ visible: true });
      await agents.click();
      await expect
        .poll(() => new URL(page.url()).pathname)
        .toMatch(/^\/workspace\/agents/);
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        lang === "ar" ? "rtl" : "ltr"
      );

      // Expanding brings back the full sidebar with labels.
      await page
        .getByTestId("sidebar-expand")
        .filter({ visible: true })
        .click();
      await expect(
        page.locator("[data-rail-center]").filter({ visible: true })
      ).toHaveCount(0);
      await expect(
        page.getByTestId("sidebar-collapse").filter({ visible: true })
      ).toBeVisible();
    });
  }

  test("mobile capability grid opens every primary destination in Arabic RTL", async ({
    page,
    context,
    baseURL,
  }) => {
    test.setTimeout(600_000);
    await context.addCookies([
      {
        name: "zooka_lang",
        value: "ar",
        url: baseURL ?? "http://localhost:3000",
      },
    ]);
    await signIn(page);
    await page.setViewportSize({ width: 390, height: 844 });

    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    for (const capability of workspaceCapabilities) {
      await page.goto("/");
      const link = page
        .getByRole("navigation", { name: "إمكانات مساحة العمل" })
        .locator(`a[href="${capability.href}"]`)
        .filter({ visible: true });
      await expect(link).toBeVisible();
      await link.scrollIntoViewIfNeeded();
      await link.click();
      await expect
        .poll(() => new URL(page.url()).pathname)
        .toBe(KNOWN_REDIRECTS[capability.href] ?? capability.href);
      await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
      await expect(page.locator("body")).not.toContainText(PAGE_FAILURE_TEXT);
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    }
    expect(pageErrors).toEqual([]);

    await page.goto("/workspace/home");
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .getByRole("button", { name: /more|المزيد/i })
      .filter({ visible: true })
      .click();
    await openWorkspaceSearch(page);
    // The "More" sheet is itself a dialog; the search dialog opens on top of it.
    await expect(page.getByRole("dialog").last()).toHaveAttribute("dir", "rtl");
    await page.getByPlaceholder("ابحث عن صفحة أو أداة...").fill("الإشعارات");
    const notifications = page.locator(
      '[data-testid="workspace-navigation-result"][data-href="/settings#notifications"]'
    );
    await expect(notifications).toBeVisible();
    await expect(notifications).toContainText("تبويب المحادثة");
    await notifications.click();
    await expect(page).toHaveURL(/\/settings#notifications$/);
    const prefs = page.locator("#notifications");
    const enable = prefs.getByRole("button", { name: "تفعيل", exact: true });
    const disable = prefs.getByRole("button", { name: "إيقاف", exact: true });
    await enable.click();
    await expect(enable).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(enable).toHaveAttribute("aria-pressed", "true");
    await disable.click();
    await expect(disable).toHaveAttribute("aria-pressed", "true");
    await expect(enable).toHaveAttribute("aria-pressed", "false");

    await page.goto("/workspace/home");
    await page
      .getByRole("button", { name: /more|المزيد/i })
      .filter({ visible: true })
      .click();
    await openWorkspaceSearch(page);
    await page
      .getByPlaceholder("ابحث عن صفحة أو أداة...")
      .fill("لوحة تحكم الاستوديو");
    const workspaceStudio = page.locator(
      '[data-testid="workspace-navigation-result"][data-href="/workspace/studio"]'
    );
    await expect(workspaceStudio).toBeVisible();
    await workspaceStudio.click();
    await expect(page).toHaveURL(/\/workspace\/studio$/);
  });
});

// #474 covers public pages without submitting the forms or sending an OTP.
test.describe("public auth accessibility at five widths", () => {
  const widths = [360, 390, 412, 768, 1440] as const;
  for (const lang of ["ar", "en"] as const) {
    for (const theme of ["light", "dark"] as const) {
      test(`${lang} ${theme}: login and registration retain one accessible label per field`, async ({
        page,
        context,
        baseURL,
      }, testInfo) => {
        test.setTimeout(120_000);
        const origin = baseURL ?? "http://localhost:3000";
        await context.addCookies([
          { name: "zooka_lang", value: lang, url: origin },
        ]);
        await page.emulateMedia({
          colorScheme: theme,
          reducedMotion: "reduce",
        });
        await page.addInitScript((choice) => {
          localStorage.setItem("zooka-cookie-consent", "rejected");
          localStorage.setItem("theme", choice);
        }, theme);
        const ar = lang === "ar";
        const labels = {
          email: ar ? "البريد الإلكتروني" : "Email Address",
          password: ar ? "كلمة المرور" : "Password",
        };
        const screens = [
          {
            autocomplete: "current-password",
            path: "/login",
            submit: ar ? "دخول" : "Sign in",
            title: ar ? "تسجيل الدخول" : "Sign In",
          },
          {
            autocomplete: "new-password",
            path: "/register",
            submit: ar ? "إنشاء الحساب" : "Sign Up",
            title: ar ? "إنشاء حساب" : "Sign Up",
          },
        ];
        for (const screen of screens) {
          const response = await page.goto(screen.path);
          expect(response?.status()).toBe(200);
          await expect(page).toHaveURL(new URL(screen.path, origin).href);
          const heading = page.getByRole("heading", {
            exact: true,
            level: 1,
            name: screen.title,
          });
          await expect(heading).toBeVisible();
          const html = page.locator("html");
          await expect(html).toHaveAttribute("lang", lang);
          await expect(html).toHaveAttribute("dir", ar ? "rtl" : "ltr");
          await expect(html).toHaveClass(
            new RegExp(`(?:^|\\s)${theme}(?:\\s|$)`)
          );
          const form = page.locator("form").filter({
            has: page.locator("input#email"),
          });
          await expect(form).toHaveCount(1);
          const submit = form.getByRole("button", {
            exact: true,
            name: screen.submit,
          });
          const passwordInput = form.locator("input#password");
          await expect(passwordInput).toHaveAttribute(
            "autocomplete",
            screen.autocomplete
          );
          for (const width of widths) {
            await page.setViewportSize({ width, height: 900 });
            await expect
              .poll(() =>
                page.evaluate(
                  () =>
                    document.documentElement.scrollWidth <= window.innerWidth &&
                    document.body.scrollWidth <= window.innerWidth
                )
              )
              .toBe(true);
            for (const [id, label] of Object.entries(labels)) {
              const field = form.locator(`input#${id}`);
              await expect(page.locator(`[id="${id}"]`)).toHaveCount(1);
              await expect(field).toBeVisible();
              await expect(field).toHaveAccessibleName(label);
              const associated = await field.evaluate((element) =>
                Array.from(
                  (element as HTMLInputElement).labels ?? [],
                  (entry) => entry.textContent?.trim()
                )
              );
              expect(associated).toEqual([label]);
              await expect(field).toHaveAttribute("required", "");
            }
            for (const control of [
              form.locator("input#email"),
              passwordInput,
              submit,
            ]) {
              await control.scrollIntoViewIfNeeded();
              const bounds = await control.boundingBox();
              if (!bounds) {
                throw new Error(`${screen.path} ${width}: control is hidden`);
              }
              expect(bounds.width).toBeGreaterThanOrEqual(40);
              expect(bounds.height).toBeGreaterThanOrEqual(40);
              expect(bounds.x).toBeGreaterThanOrEqual(-1);
              expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
              await control.click({ trial: true, timeout: 5000 });
            }
            const image = `${screen.path.slice(1)}-${lang}-${theme}-${width}.png`;
            await page.screenshot({
              animations: "disabled",
              fullPage: true,
              path: testInfo.outputPath(image),
            });
          }
        }
      });
    }
  }
});
