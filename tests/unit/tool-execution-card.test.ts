import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToolExecutionCard } from "@/components/agent/tool-execution-card";
import type { ExecutionLogEntry } from "@/lib/ai/execution-status";

vi.mock("@/components/billing-provider", () => ({
  useBilling: () => ({ lang: "en" }),
}));
vi.mock("@/components/google-workspace-consent-notice", () => ({
  googleWorkspaceAccess: () => null,
}));

const entry: ExecutionLogEntry = {
  tool: "runCode",
  toolCallId: "call",
  executionId: "exec",
  status: "SUCCESS",
  approved: true,
  startedAt: "2026-12-25T00:00:00Z",
  durationMs: 100,
};
const path = "/api/files/workspace/computer/run/out.txt";
const result = {
  success: true,
  exitCode: 0,
  executionId: "exec",
  files: [{ name: "out.txt", path }],
  path,
  billingStatus: "settled",
  creditsCharged: 2,
};

beforeEach(() => {
  vi.stubGlobal("window", { location: { origin: "https://example.test" } });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function render(
  output: unknown,
  ledger = [entry],
  isReadonly = false,
  state = "output-available"
) {
  return renderToStaticMarkup(
    createElement(ToolExecutionCard, {
      chatId: "synthetic-chat",
      part: {
        type: "tool-runCode",
        toolCallId: "call",
        state,
        output,
        approval: { id: "approval" },
        input: { code: "print(1)" },
      },
      ledger,
      isReadonly,
      addToolApprovalResponse: vi.fn(),
    })
  );
}

it.each([{ success: false, exitCode: 1 }, { error: "timeout" }])(
  "shows settled charges on failed runs without delivering files (%j)",
  (failure) => {
    const html = render({ ...result, ...failure }, [
      { ...entry, status: "FAILED" },
    ]);
    expect(html).toContain("2 credits");
    expect(html).toContain("computer:call");
    expect(html).toContain('data-status="FAILED"');
    expect(html).not.toContain("href=");
  }
);

it("shows reservation evidence without quoting a charge for an unconfirmed timeout", () => {
  const html = render({
    ...result,
    error: "timeout",
    billingStatus: "unconfirmed",
    creditReservation: { reference: "computer:hold" },
  });
  expect(html).toContain("Settlement unconfirmed");
  expect(html).toContain("computer:hold");
  expect(html).not.toContain("credits");
  expect(html).not.toContain("href=");
  expect(
    render({ error: "duplicate_run", billingReference: "computer:duplicate" })
  ).toContain("computer:duplicate");
});

it("only delivers files for a matching approved success to the owner", () => {
  expect(render(result)).toContain(`href="${path}"`);
  expect(render(result, [])).not.toContain("href=");
  expect(render(result, [{ ...entry, approved: false }])).not.toContain(
    "href="
  );
  expect(
    render(result, [{ ...entry, executionId: "different" }])
  ).not.toContain("href=");
  expect(render({ ...result, exitCode: 1 })).not.toContain("href=");
  expect(
    render({
      ...result,
      files: [{ name: "out", path: "https://evil.example/api/files/out" }],
    })
  ).not.toContain("href=");
  const readonly = render(result, [entry], true);
  expect(readonly).not.toContain("href=");
  expect(readonly).not.toContain("credits");
  expect(readonly).not.toContain("computer:call");
});

it("keeps the run behind the approval prompt", () => {
  const html = render(result, [], false, "approval-requested");
  expect(html).toContain("print(1)");
  expect(html).toContain("tool-approve");
  expect(html).toContain("tool-deny");
  expect(html).not.toContain("credits");
  expect(html).not.toContain("href=");
});
