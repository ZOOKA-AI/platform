import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { proxy } from "@/proxy";

vi.mock("next-auth/jwt", () => ({ getToken: async () => null }));

const endpoint = "/api/agents/scheduler";
const token: string = randomUUID();
const cron = randomUUID();

function machineCall(method: string, path = endpoint, value: string = token) {
  return proxy(
    new NextRequest(new URL(path, "https://local.example"), {
      method,
      headers: { "x-scheduler-token": value },
    })
  );
}

beforeEach(() => {
  vi.stubEnv("SCHEDULER_TOKEN", token);
  vi.stubEnv("CRON_SECRET", cron);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test.each(["GET", "POST"])(
  "%s forwards the exact scheduler endpoint for the dedicated credential without a browser session",
  async (method) => {
    const response = await machineCall(method);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  }
);

test("missing, invalid, and cron credentials cannot grant direct-header access", async () => {
  for (const value of ["", randomUUID(), cron]) {
    expect((await machineCall("GET", endpoint, value)).status).toBe(401);
  }
  vi.stubEnv("SCHEDULER_TOKEN", undefined);
  expect((await machineCall("POST")).status).toBe(401);
});

test.each([
  ["POST", "/api/agents/queue/run"],
  ["GET", "/api/agents/scheduler/history"],
  ["GET", "/api/agents/scheduler-other"],
  ["PATCH", endpoint],
  ["DELETE", endpoint],
])(
  "a scheduler credential gives no session for %s %s",
  async (method, path) => {
    expect((await machineCall(method, path)).status).toBe(401);
  }
);
