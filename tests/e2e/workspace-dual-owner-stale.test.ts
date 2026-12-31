import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

const required = process.env.ZOOKA_ACCEPTANCE_REQUIRED === "1";
const disposable =
  process.env.GITHUB_ACTIONS === "true" &&
  process.env.GITHUB_WORKFLOW === "gate" &&
  process.env.DATABASE_URL === "postgresql://ci:ci@127.0.0.1:5432/ci" &&
  process.env.ZOOKA_TEST_USER_EMAIL === "ci-acceptance@zooka.test";

test("one synthetic owner cannot accidentally rename or create a project in the other workspace from a stale tab", async ({
  browser,
  baseURL,
}) => {
  if (required) {
    expect(disposable, "strict isolated gate database required").toBe(true);
  }
  // biome-ignore lint/suspicious/noSkippedTests: never seed or mutate outside the exact disposable CI database.
  test.skip(
    !disposable,
    "This test is permitted only on the disposable CI database"
  );
  test.setTimeout(120_000);

  const email = process.env.ZOOKA_TEST_USER_EMAIL ?? "";
  const password = process.env.ZOOKA_TEST_USER_PASSWORD ?? "";
  expect(email && password).toBeTruthy();
  const origin = baseURL ?? "http://localhost:3000";
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1280, height: 900 },
  });
  const sql = postgres("postgresql://ci:ci@127.0.0.1:5432/ci", {
    max: 1,
    onnotice: () => undefined,
  });
  const tag = randomUUID().slice(0, 8);
  const nameA = `Synthetic Abrar ${tag}`;
  const nameB = `Synthetic Royal ${tag}`;
  const projectA = `Synthetic project A ${tag}`;
  const projectB = `Synthetic project B ${tag}`;
  const wrongName = `Stale rename ${tag}`;
  const wrongProject = `Stale project ${tag}`;
  try {
    await context.addCookies([
      { name: "zooka_lang", value: "en", url: origin },
    ]);
    await context.addInitScript(() => {
      window.localStorage.setItem("zooka-cookie-consent", "rejected");
    });
    const oldPage = await context.newPage();
    await oldPage.goto("/login");
    await oldPage
      .getByPlaceholder(/user@acme\.com/i)
      .filter({ visible: true })
      .fill(email);
    await oldPage
      .getByLabel(/password/i)
      .filter({ visible: true })
      .fill(password);
    await oldPage
      .getByRole("button", { name: /sign in/i })
      .filter({ visible: true })
      .click();
    await oldPage.waitForURL((url) => !url.pathname.startsWith("/login"), {
      timeout: 30_000,
    });
    await oldPage.goto("/workspace");
    const displayed = oldPage
      .locator('form input[name="displayedOrganizationId"]')
      .first();
    await expect(displayed).toHaveValue(/^[0-9a-f-]{36}$/i);
    const a = await displayed.inputValue();

    const [account] = await sql`select id from "User" where email=${email}`;
    expect(account?.id).toBeTruthy();
    const [membership] =
      await sql`select role from "OrganizationMember" where "userId"=${account.id} and "organizationId"=${a}`;
    expect(membership?.role).toBe("owner");
    const b = randomUUID();
    await sql`insert into "Organization" (id,name) values (${b},${nameB})`;
    await sql`insert into "OrganizationMember" ("organizationId","userId",role) values (${b},${account.id},'owner')`;

    const firstRename = await oldPage.request.patch("/api/workspace", {
      data: { name: nameA, displayedOrganizationId: a },
    });
    expect(firstRename.status()).toBe(200);
    const firstProject = await oldPage.request.post("/api/workspace/projects", {
      data: { name: projectA, displayedOrganizationId: a },
    });
    expect(firstProject.status()).toBe(201);
    const projectPage = await context.newPage();
    await projectPage.goto("/workspace/projects");
    await projectPage
      .getByRole("textbox", { name: "Project name", exact: true })
      .fill(wrongProject);
    await oldPage.goto("/workspace/home");
    // Responsive layouts can mount two copies, but only the accessible desktop
    // control should be selected. Never choose a hidden duplicate by index.
    const renameButton = oldPage
      .getByRole("button", { name: "Rename", exact: true })
      .filter({ visible: true });
    if ((await renameButton.count()) === 0) {
      await oldPage
        .getByTestId("sidebar-expand")
        .filter({ visible: true })
        .click();
    }
    await expect(renameButton).toHaveCount(1, { timeout: 10_000 });
    await renameButton.click();
    const dialog = oldPage.getByRole("dialog", { name: "Rename workspace" });
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    console.log("QA visible rename dialog opened");
    await dialog
      .getByRole("textbox", { name: "Workspace name" })
      .fill(wrongName);

    const switchPage = await context.newPage();
    await switchPage.goto("/workspace");
    await switchPage.getByLabel("Switch workspace").selectOption(b);
    await switchPage
      .getByRole("button", { name: "Switch", exact: true })
      .click();
    await expect(
      switchPage.getByRole("heading", { name: nameB, exact: true })
    ).toBeVisible({ timeout: 30_000 });

    console.log("QA workspace B selected");
    const renameResponse = oldPage.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/workspace" &&
        r.request().method() === "PATCH",
      { timeout: 15_000 }
    );
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    expect((await renameResponse).status()).toBe(409);
    console.log("QA stale rename rejected");
    const createResponse = projectPage.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/workspace/projects" &&
        r.request().method() === "POST",
      { timeout: 15_000 }
    );
    await projectPage
      .getByRole("button", { name: "إنشاء / Create", exact: true })
      .click();
    expect((await createResponse).status()).toBe(409);
    const staleList = await switchPage.request.get("/api/workspace/projects", {
      headers: { "x-zooka-workspace-id": a },
    });
    expect(staleList.status()).toBe(409);
    const staleRegistry = await switchPage.request.get("/api/agents/registry", {
      headers: { "x-zooka-workspace-id": a },
    });
    expect(staleRegistry.status()).toBe(409);
    const currentRegistry = await switchPage.request.get(
      "/api/agents/registry",
      {
        headers: { "x-zooka-workspace-id": b },
      }
    );
    expect(currentRegistry.status()).toBe(200);

    const valid = await switchPage.request.post("/api/workspace/projects", {
      data: { name: projectB, displayedOrganizationId: b },
    });
    expect(valid.status()).toBe(201);
    const bList = await switchPage.request.get("/api/workspace/projects", {
      headers: { "x-zooka-workspace-id": b },
    });
    expect(bList.status()).toBe(200);
    const bBody = await bList.text();
    expect(bBody).toContain(projectB);
    expect(bBody).not.toContain(projectA);

    await switchPage.goto("/workspace");
    await switchPage.getByLabel("Switch workspace").selectOption(a);
    await switchPage
      .getByRole("button", { name: "Switch", exact: true })
      .click();
    await expect(
      switchPage.getByRole("heading", { name: nameA, exact: true })
    ).toBeVisible();
    const aList = await switchPage.request.get("/api/workspace/projects", {
      headers: { "x-zooka-workspace-id": a },
    });
    expect(aList.status()).toBe(200);
    const aBody = await aList.text();
    expect(aBody).toContain(projectA);
    expect(aBody).not.toContain(projectB);

    const names =
      await sql`select id,name from "Organization" where id in (${a},${b})`;
    expect(names.find((row) => row.id === a)?.name).toBe(nameA);
    expect(names.find((row) => row.id === b)?.name).toBe(nameB);
    const rows =
      await sql`select "organizationId",name from "AgentProject" where "organizationId" in (${a},${b}) and name in (${projectA},${projectB},${wrongProject})`;
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => [row.organizationId, row.name])).toEqual(
      expect.arrayContaining([
        [a, projectA],
        [b, projectB],
      ])
    );
    console.log(
      "PASS same owner, two workspaces, actual UI switch, stale rename/create rejected, persisted names and projects isolated"
    );
  } finally {
    await Promise.allSettled([context.close(), sql.end({ timeout: 3 })]);
  }
});
