import { expect, test } from "@playwright/test";
import postgres from "postgres";

const enabled = process.env.ZOOKA_INSPECTOR_RESTART_FAULT_DB === "1";
const email = process.env.ZOOKA_TEST_USER_EMAIL ?? "";
const password = process.env.ZOOKA_TEST_USER_PASSWORD ?? "";
const loopback = new Set(["127.0.0.1", "localhost"]);

function ciDatabaseUrl(name: string) {
  const raw = process.env[name];
  if (!raw) {
    throw new Error(`${name} must identify the disposable database`);
  }
  const url = new URL(raw);
  if (
    !loopback.has(url.hostname) ||
    url.pathname !== "/ci" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "The failure fixture must never run outside an isolated loopback ci database"
    );
  }
  return url;
}

test("a real failed 1/1 inspection can start a distinct successful run and retain its failure", async ({
  page,
  baseURL,
}) => {
  // biome-ignore lint/suspicious/noSkippedTests: A real table fault is allowed only with an explicitly opted-in, disposable local database.
  test.skip(
    !enabled,
    "explicitly opt in against a dedicated local CI server and database"
  );
  expect(loopback.has(new URL(baseURL ?? "").hostname)).toBe(true);
  expect(email).toMatch(/@zooka\.test$/);
  expect(password.length).toBeGreaterThan(0);
  const target = ciDatabaseUrl("DATABASE_URL");
  const adminUrl = ciDatabaseUrl("ZOOKA_TEST_PG_ADMIN");
  expect(adminUrl.port).toBe(target.port);
  if (process.env.TENANT_RLS_ENABLED === "on") {
    expect(ciDatabaseUrl("DATABASE_URL_TENANT").port).toBe(target.port);
  }

  await page.addInitScript(() =>
    localStorage.setItem("zooka-cookie-consent", "rejected")
  );
  // Authenticate through the real Auth.js CSRF and credentials routes. The
  // request context shares its cookie jar with the Chromium tab.
  const csrf = await page.request.get("/api/auth/csrf", {
    failOnStatusCode: true,
  });
  const { csrfToken } = await csrf.json();
  expect(typeof csrfToken).toBe("string");
  await page.request.post("/api/auth/callback/credentials", {
    headers: { "X-Auth-Return-Redirect": "1" },
    form: { csrfToken, email, password, callbackUrl: "/workspace/home" },
    failOnStatusCode: true,
  });
  const session = await page.request.get("/api/auth/session", {
    failOnStatusCode: true,
  });
  expect((await session.json()).user?.email).toBe(email);
  await page.goto("/workspace/agent/commands");
  const field = page.getByRole("textbox", { name: "أمر الوكيل" });
  await expect(field).toBeEditable();
  await field.fill("افحص المنصة");

  const admin = postgres(adminUrl.href, { max: 1 });
  let renamed = false;
  let oldId = "";
  let firstOutcome: unknown;
  try {
    await admin`set lock_timeout = '2s'`;
    // A real, reversible availability fault on the last read by the inspection tool.
    // The test never patches HTTP responses, edits tenant rows, or changes RLS.
    await admin`alter table "AgentSchedule" rename to "AgentSchedule_fault_test"`;
    renamed = true;
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/agent/commands") &&
          r.request().method() === "POST"
      ),
      page.getByRole("button", { name: "نفّذ", exact: true }).click(),
    ]);
    const result = await response.json();
    expect(response.status()).toBe(200);
    expect(result.execution?.taskId).toMatch(/^[a-f\d-]{36}$/i);
    oldId = result.execution.taskId;
    firstOutcome = result.execution;
  } finally {
    try {
      if (renamed) {
        await admin`alter table "AgentSchedule_fault_test" rename to "AgentSchedule"`;
      }
    } finally {
      await admin.end();
    }
  }

  const taskUrl = (id: string) => `/api/agents/tasks/${id}`;
  const detail = async (id: string) => {
    const response = await page.request.get(taskUrl(id), {
      failOnStatusCode: true,
    });
    return response.json();
  };

  const failed = await detail(oldId);
  expect(
    { outcome: firstOutcome, task: failed.task },
    "a genuine inspection SQL error must settle the task and retain its consumed attempt"
  ).toMatchObject({
    outcome: { taskId: oldId, phase: "failed" },
    task: { id: oldId, status: "failed", attempts: 1, maxAttempts: 1 },
  });
  expect(failed.progress.stage).toBe("failed");
  expect(failed.error).toBeTruthy();

  await page.goto("/workspace/commander");
  const row = page
    .getByRole("row")
    .filter({ hasText: "Platform readiness inspection" })
    .filter({ hasText: /فشلت|فاشلة|فشل/ });
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: "التفاصيل" }).click();
  await expect(page.getByText("المحاولات: 1/1", { exact: true })).toBeVisible();
  const restart = page.getByRole("button", { name: /ابدأ فحصًا جديدًا/ });
  await expect(restart).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  const [restartResponse] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith(`${taskUrl(oldId)}/restart`) &&
        r.request().method() === "POST"
    ),
    restart.click(),
  ]);
  expect(restartResponse.status()).toBe(202);
  const { task: newTask, restartedFrom } = await restartResponse.json();
  expect(restartedFrom).toBe(oldId);
  expect(newTask.id).toMatch(/^[a-f\d-]{36}$/i);
  expect(newTask.id).not.toBe(oldId);

  await expect
    .poll(async () => (await detail(newTask.id)).progress.stage, {
      timeout: 30_000,
    })
    .toBe("completed");
  const recovered = await detail(newTask.id);
  expect(recovered.task).toMatchObject({
    id: newTask.id,
    attempts: 1,
    maxAttempts: 1,
  });
  expect(recovered.evidence).toMatchObject({
    present: true,
    tool: "workspace_readiness_inspect",
    reference: expect.stringMatching(/^execution:/),
  });
  expect(recovered.evidence.summary).toContain("Owner platform check");
  const stillFailed = await detail(oldId);
  expect(stillFailed.task).toMatchObject({
    id: oldId,
    attempts: 1,
    maxAttempts: 1,
  });
  expect(stillFailed.progress.stage).toBe("failed");
  expect(stillFailed.error).toEqual(failed.error);
  const audit = page.getByText(new RegExp(`New task ${newTask.id}`));
  await expect(audit).toBeVisible({ timeout: 15_000 });
  // If the server's first answer was lost, replaying the same legitimate
  // request must resolve to the original successor, not create another.
  const repeated = await page.request.post(`${taskUrl(oldId)}/restart`, {
    data: { reason: "restart_from_task_panel" },
  });
  expect(repeated.status()).toBe(202);
  expect((await repeated.json()).task.id).toBe(newTask.id);
  await page.getByRole("button", { name: "إغلاق", exact: true }).click();
  await page.getByRole("button", { name: "تحديث", exact: true }).click();
  const completedRow = page
    .getByRole("row")
    .filter({ hasText: "Platform readiness inspection" })
    .filter({ hasText: "مكتملة" });
  await expect(completedRow).toHaveCount(1, { timeout: 15_000 });
  await expect(
    page.getByRole("row").filter({ hasText: "Platform readiness inspection" })
  ).toHaveCount(2);
  await completedRow.getByRole("button", { name: "التفاصيل" }).click();
  await expect(
    page.getByText("الدليل مسجَّل ومُتحقَّق منه من قاعدة البيانات.", { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText(recovered.evidence.reference, { exact: true })
  ).toBeVisible();
});
