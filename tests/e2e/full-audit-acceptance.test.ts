import { expect, test } from "@playwright/test";

/**
 * «افحص المنصة بالكامل» in a real browser, with a real sign-in, on the gate's own database.
 *
 * What it proves (owner decision 2026-12-10, #554):
 * - the full audit runs as its own agent through skill_run, with the platform-audit skill;
 * - each of the four steps reports its own result, and a step that cannot run here (no
 *   Vercel or GitHub connection in CI) is named as failed, never hidden behind a pass;
 * - the plain «افحص المنصة» still goes to the single-tool inspector.
 */

const email = process.env.ZOOKA_TEST_USER_EMAIL ?? "";
const password = process.env.ZOOKA_TEST_USER_PASSWORD ?? "";
const required = process.env.ZOOKA_ACCEPTANCE_REQUIRED === "1";
const loopback = new Set(["127.0.0.1", "localhost"]);
const AUDIT_TOOLS = [
  "workspace_readiness_inspect",
  "vercel_deployment_inspect",
  "github_repo_inspect",
  "connector_status",
];

interface CommandResult {
  ok: boolean;
  command?: string;
  data?: {
    ranNow?: {
      ok?: boolean;
      tool?: string;
      status?: string;
      error?: string;
      summary?: string;
    };
  };
}

async function runCommand(
  page: import("@playwright/test").Page,
  text: string
): Promise<CommandResult> {
  const field = page.getByRole("textbox", { name: "أمر الوكيل" });
  await expect(field).toBeEditable();
  await field.fill(text);
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/agent/commands") &&
        r.request().method() === "POST"
    ),
    page.getByRole("button", { name: "نفّذ", exact: true }).click(),
  ]);
  expect(response.status()).toBe(200);
  return (await response.json()) as CommandResult;
}

test("«افحص المنصة بالكامل» runs the audit agent and reports every step honestly", async ({
  page,
  baseURL,
}) => {
  // biome-ignore lint/suspicious/noSkippedTests: runs only where the gate created a sign-in on its own database.
  test.skip(
    !(required && email && password),
    "needs the gate's acceptance user"
  );
  expect(loopback.has(new URL(baseURL ?? "").hostname)).toBe(true);
  expect(email).toMatch(/@zooka\.test$/);

  await page.addInitScript(() =>
    localStorage.setItem("zooka-cookie-consent", "rejected")
  );
  const csrf = await page.request.get("/api/auth/csrf", {
    failOnStatusCode: true,
  });
  const { csrfToken } = await csrf.json();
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

  const audit = await runCommand(page, "افحص المنصة بالكامل");
  expect(audit.command).toBe("agents.audit");
  const ran = audit.data?.ranNow;
  expect(ran?.tool, `run outcome: ${JSON.stringify(ran)}`).toBe("skill_run");
  const summary = ran?.summary ?? "";
  // One line per run, from the skill itself: "[platform-audit] Platform Audit: n/4 steps passed."
  expect(summary, `run outcome: ${JSON.stringify(ran)}`).toMatch(
    /^\[platform-audit\] Platform Audit: [0-4]\/4 steps passed\./
  );
  const passed = Number(summary.match(/: ([0-4])\/4 steps passed/)?.[1]);
  if (ran?.ok) {
    expect(passed).toBe(4);
  } else {
    expect(ran?.error).toBe("skill_steps_failed");
    // Every failed step is named with its own error; the count and the names agree.
    const failed = AUDIT_TOOLS.filter((tool) => summary.includes(`${tool}:`));
    expect(failed.length).toBe(4 - passed);
  }
  // The workspace's own readiness needs nothing outside the platform, so it passes here.
  expect(summary).not.toContain("workspace_readiness_inspect:");
  expect(passed).toBeGreaterThanOrEqual(1);

  const plain = await runCommand(page, "افحص المنصة");
  expect(plain.command).toBe("agents.inspect");
  expect(plain.data?.ranNow?.tool).toBe("workspace_readiness_inspect");
});
