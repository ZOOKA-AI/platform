import {
  type APIRequestContext,
  type Browser,
  expect,
  test,
} from "@playwright/test";
import { requiresFixture } from "./acceptance-guard";

/**
 * Beta Tier 1 — workspace isolation, verified via the API and document library.
 * Two unrelated users, each in their own workspace. User A creates a project, a
 * document and a workspace secret; user B tries to read, change and delete each
 * one by id. Every attempt must fail, and A's data must be intact afterwards.
 * The users exist only in the gate's throwaway database.
 */
const userA = {
  email: process.env.ZOOKA_TEST_USER_EMAIL,
  password: process.env.ZOOKA_TEST_USER_PASSWORD,
};
const userB = {
  email: process.env.ZOOKA_TEST_USER2_EMAIL,
  password: process.env.ZOOKA_TEST_USER2_PASSWORD,
};
const required = process.env.ZOOKA_ACCEPTANCE_REQUIRED === "1";

async function signedIn(
  browser: Browser,
  baseURL: string,
  who: { email?: string; password?: string }
) {
  const context = await browser.newContext({ baseURL });
  await context.addCookies([{ name: "zooka_lang", value: "en", url: baseURL }]);
  const page = await context.newPage();
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("zooka-cookie-consent", "rejected");
    } catch {
      // storage unavailable
    }
  });
  await page.goto("/login");
  await page
    .getByPlaceholder(/user@acme\.com/i)
    .filter({ visible: true })
    .fill(who.email ?? "");
  await page
    .getByLabel(/password/i)
    .filter({ visible: true })
    .fill(who.password ?? "");
  await page
    .getByRole("button", { name: /sign in/i })
    .filter({ visible: true })
    .click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 30_000,
  });
  // First visit provisions the user's own workspace.
  await page.goto("/workspace/home");
  return { context, request: page.request as APIRequestContext };
}

const denied = (status: number) =>
  status === 401 || status === 403 || status === 404;

const prerequisites = requiresFixture(
  required || Boolean(userA.email && userB.email),
  "needs two acceptance users (set by the gate)"
);

test.describe("workspace isolation (direct API)", prerequisites, () => {
  test("user B cannot read, change or delete user A's project, document or secret", async ({
    browser,
    baseURL,
  }) => {
    expect(
      userA.email && userA.password && userB.email && userB.password,
      "two users are required"
    ).toBeTruthy();
    const origin = baseURL ?? "http://localhost:3000";
    const a = await signedIn(browser, origin, userA);
    const b = await signedIn(browser, origin, userB);
    const tag = Date.now().toString(36);

    // --- A creates data in A's workspace.
    const session = await (await a.request.get("/api/auth/session")).json();
    const displayedOrganizationId = session?.user?.organizationId;
    expect(displayedOrganizationId).toBeTruthy();
    const projectRes = await a.request.post("/api/workspace/projects", {
      data: { name: `Isolation A ${tag}`, displayedOrganizationId },
    });
    expect(projectRes.status(), await projectRes.text()).toBe(201);
    const projectId: string = (await projectRes.json()).project.id;

    const documentId = crypto.randomUUID();
    const docRes = await a.request.post(`/api/document?id=${documentId}`, {
      data: {
        title: `Isolation doc ${tag}`,
        kind: "text",
        content: "A's private text",
      },
    });
    expect(docRes.ok(), await docRes.text()).toBeTruthy();

    const revised = await a.request.post(`/api/document?id=${documentId}`, {
      data: {
        title: `Updated private doc ${tag}`,
        kind: "text",
        content: "A's private text after editing",
      },
    });
    expect(revised.ok()).toBeTruthy();
    const library = await a.context.newPage();
    // Ignore the hidden streaming placeholder and the language switcher's
    // alternate URL, while still rejecting two visible rows for the same id.
    const link = library
      .locator(`main a[href="/workspace/documents?artifact=${documentId}"]`)
      .filter({ visible: true });
    const article = library.locator("main article").filter({ visible: true });
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await library.setViewportSize(viewport);
      await library.goto("/workspace/documents");
      await expect(link).toHaveCount(1);
      await expect(link).toHaveText(`Updated private doc ${tag}`);
      await link.click();
      await expect(article).toHaveText("A's private text after editing");
      await library.reload();
      await expect(article).toHaveText("A's private text after editing");
      await expect(link).toHaveCount(1);
    }
    const download = await a.request.get(
      `/api/document?id=${documentId}&download=1`
    );
    expect(download.status()).toBe(200);
    expect(await download.text()).toBe("A's private text after editing");
    const hidden = await b.request.get(
      `/workspace/documents?artifact=${documentId}`
    );
    const html = await hidden.text();
    expect(html).not.toContain(`Updated private doc ${tag}`);
    expect(html).not.toContain("A's private text after editing");
    const blockedDownload = await b.request.get(
      `/api/document?id=${documentId}&download=1`
    );
    expect(denied(blockedDownload.status())).toBe(true);

    const secretName = `ISOLATION_A_${tag.toUpperCase()}`;
    const secretRes = await a.request.post("/api/workspace/secrets", {
      data: { name: secretName, value: "a-only-value" },
    });
    expect(secretRes.status(), await secretRes.text()).toBe(201);

    // --- B, signed in to B's own workspace, goes straight for A's ids.
    const reads = [
      `/api/workspace/projects/${projectId}`,
      `/api/workspace/projects/${projectId}/documents`,
      `/api/workspace/projects/${projectId}/agents`,
      `/api/document?id=${documentId}`,
    ];
    for (const path of reads) {
      const res = await b.request.get(path);
      const text = await res.text();
      expect(text, `B GET ${path} leaks A's data`).not.toContain(
        "A's private text"
      );
      expect(text, `B GET ${path} leaks A's project`).not.toContain(
        `Isolation A ${tag}`
      );
      if (res.status() === 200) {
        // Sub-collection reads are scoped to the caller's workspace: allowed to answer,
        // but only with B's own (empty) data, never A's.
        const body = JSON.parse(text) as Record<string, unknown>;
        const lists = Object.values(body).filter(Array.isArray) as unknown[][];
        expect(
          lists.length,
          `B GET ${path} → 200 must be a list`
        ).toBeGreaterThan(0);
        for (const list of lists) {
          expect(list, `B GET ${path} returned A's rows`).toEqual([]);
        }
      } else {
        expect(denied(res.status()), `B GET ${path} → ${res.status()}`).toBe(
          true
        );
      }
    }

    const projectList = await b.request.get("/api/workspace/projects");
    expect(projectList.ok()).toBeTruthy();
    expect(await projectList.text()).not.toContain(projectId);

    const secretList = await b.request.get("/api/workspace/secrets");
    expect(secretList.ok()).toBeTruthy();
    const secretText = await secretList.text();
    expect(secretText).not.toContain(secretName);
    expect(secretText).not.toContain("a-only-value");

    const patch = await b.request.patch(
      `/api/workspace/projects/${projectId}`,
      { data: { name: "taken over" } }
    );
    expect(
      denied(patch.status()) || patch.status() === 400,
      `B PATCH → ${patch.status()}`
    ).toBe(true);
    const del = await b.request.delete(`/api/workspace/projects/${projectId}`);
    expect(
      denied(del.status()) || del.status() === 400,
      `B DELETE project → ${del.status()}`
    ).toBe(true);
    const docDel = await b.request.delete(
      `/api/document?id=${documentId}&timestamp=0`
    );
    expect(
      denied(docDel.status()),
      `B DELETE document → ${docDel.status()}`
    ).toBe(true);
    const docWrite = await b.request.post(`/api/document?id=${documentId}`, {
      data: { title: "overwritten", kind: "text", content: "B was here" },
    });
    // Saving under A's id either fails or creates a version inside B's own workspace;
    // it must never change what A sees (checked below).
    expect(
      denied(docWrite.status()) || docWrite.ok(),
      `B POST with A's id → ${docWrite.status()}`
    ).toBe(true);

    // --- A's data is intact.
    const after = await a.request.get(`/api/workspace/projects/${projectId}`);
    expect(after.status()).toBe(200);
    expect(await after.text()).toContain(`Isolation A ${tag}`);
    const docAfter = await a.request.get(`/api/document?id=${documentId}`);
    expect(docAfter.ok()).toBeTruthy();
    const docText = await docAfter.text();
    expect(docText).toContain("A's private text");
    expect(docText).not.toContain("B was here");
    const secretsAfter = await a.request.get("/api/workspace/secrets");
    expect(await secretsAfter.text()).toContain(secretName);

    await a.context.close();
    await b.context.close();
  });
});
