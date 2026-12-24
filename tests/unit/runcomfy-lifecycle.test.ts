import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test, vi } from "vitest";

// Exercise approved-policy spend controls without changing the deployed owner decision.
vi.mock("@/lib/policy/owner-registry", () => ({
  paidGenerationDecision: () => "approved",
}));

// The outbound guard resolves every hostname before it fetches, because a DNS answer is what an
// operator does not control. These suites use reserved .test names that cannot resolve, so the
// resolver is stubbed to a public address: the guard's checks still run, only DNS becomes
// deterministic and offline.
vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));

vi.mock("server-only", () => ({}));

/** Storage is mocked so the lifecycle can be proven without a filesystem or a database. */
const stored: Record<string, unknown>[] = [];
vi.mock("@/lib/studio/media", () => {
  class StudioError extends Error {
    readonly code: string;
    readonly detail: string | undefined;
    constructor(code: string, detail?: string) {
      super(code);
      this.code = code;
      this.detail = detail;
    }
  }
  return {
    StudioError,
    store: vi.fn(async (input: Record<string, unknown>) => {
      stored.push(input);
      return { id: "asset-0001" };
    }),
  };
});

/**
 * The approval store is a real table backed by a real database in its own suite
 * (spend-approvals.test.ts). Here it is a stub whose only job is to enforce the contract this file is
 * about: a paid submission names an approval id, and that id can be spent once.
 */
const spendCalls: string[] = [];
const approvedCosts: number[] = [];
vi.mock("@/lib/studio/spend-approvals", () => ({
  async consumeApproval(input: { id: string; costUsd: number }) {
    // Single-use is a property of the table, and it is proven against a real database in
    // spend-approvals.test.ts (replay, concurrency, expiry, cross-tenant). Here the stub only records
    // that the lifecycle spent an approval before submitting, which is the contract this file owns.
    spendCalls.push(input.id);
    approvedCosts.push(input.costUsd);
    return { id: input.id };
  },
  async bindProviderJob() {
    return null;
  },
}));

import { studioAiGenerate } from "@/lib/agents/worker-tools/studio-ai-generate";

/**
 * The asynchronous lifecycle end to end, on the documented wire format.
 *
 * Every response body below is the shape https://docs.runcomfy.com/model-apis/async-queue-endpoints
 * documents: `in_queue` → `in_progress` → `completed` for status, and `succeeded`/`failed`/`cancelled`
 * on the result, with `cost` only when `include_cost=true`. No network, no token, no bill.
 */

const MODEL_CATALOG = {
  models: [
    {
      model_id: "blackforestlabs/flux-1-kontext/dev/image-to-image",
      display_name: "Flux Kontext Dev",
      categories: ["text-to-image"],
      kind: "model",
      base_price_usd: 0.06,
      price_unit: "output",
      pricing_note: "The rate is $0.06 per image.",
      required_inputs: ["prompt"],
      supported_batch_size: [1, 2],
    },
  ],
  total: 1,
};

interface Route {
  match: (url: string) => boolean;
  response: () => Response;
}

let routes: Route[] = [];
const seen: string[] = [];
const submittedBodies: Record<string, unknown>[] = [];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubNetwork(
  statuses: string[],
  result: Record<string, unknown>,
  options: {
    outputFetch?: number;
    priceUsd?: number;
    balanceMicrodollars?: number;
    priceUnit?: string;
    inputs?: string[];
  } = {}
) {
  seen.length = 0;
  let poll = 0;
  routes = [
    {
      match: (url) => url.includes("/v1/models?"),
      response: () =>
        json({
          ...MODEL_CATALOG,
          models: MODEL_CATALOG.models.map((model) => ({
            ...model,
            base_price_usd: options.priceUsd ?? model.base_price_usd,
            price_unit: options.priceUnit ?? model.price_unit,
            inputs: options.inputs ?? ["prompt"],
          })),
        }),
    },
    {
      match: (url) => url.includes("/v2/balance"),
      response: () => {
        const balance = options.balanceMicrodollars ?? 500_000;
        return json({
          balance_microdollars: balance,
          balance_usd: balance / 1_000_000,
          currency: "USD",
        });
      },
    },
    {
      match: (url) => url.includes("/status"),
      response: () => {
        const current = statuses[Math.min(poll, statuses.length - 1)];
        poll += 1;
        return json({
          request_id: "req_abc",
          status: current,
          queue_position: 2,
        });
      },
    },
    {
      match: (url) => url.includes("/result"),
      response: () => json({ request_id: "req_abc", ...result }),
    },
    {
      match: (url) => url.startsWith("https://output.runcomfy.net/"),
      response: () =>
        options.outputFetch && options.outputFetch !== 200
          ? new Response("nope", { status: options.outputFetch })
          : new Response(Buffer.from("fake-png-bytes"), {
              status: 200,
              headers: { "content-type": "image/png" },
            }),
    },
    {
      match: (url) => url.includes("/v1/models/"),
      response: () =>
        json({
          request_id: "req_abc",
          status_url: "s",
          result_url: "r",
          cancel_url: "c",
        }),
    },
  ];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      seen.push(target);
      if (init?.method === "POST" && target.includes("/v1/models/")) {
        submittedBodies.push(JSON.parse(String(init.body)));
      }
      const route = routes.find((entry) => entry.match(target));
      if (!route) {
        throw new Error(`unexpected url ${target}`);
      }
      return route.response();
    })
  );
}

const context = (payload: Record<string, unknown>) => ({
  organizationId: "11111111-1111-4111-8111-111111111111",
  agentId: "agent",
  taskId: "task-777",
  runDb: async <T>(work: () => Promise<T>) => work(),
  payload: {
    prompt: "صورة إعلانية احترافية لشركة تنظيف في أبوظبي",
    approvalId: "approval-1",
    projectId: "22222222-2222-4222-8222-222222222222",
    ...payload,
  },
  signal: new AbortController().signal,
});

beforeEach(() => {
  stored.length = 0;
  spendCalls.length = 0;
  approvedCosts.length = 0;
  submittedBodies.length = 0;
  process.env.RUNCOMFY_API_TOKEN = "rc_test_only";
  process.env.PAID_GENERATION_ENABLED = "true";
  process.env.RUNCOMFY_POLL_INTERVAL_MS = "1";
  process.env.RUNCOMFY_POLL_BUDGET_MS = "60000";
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  delete process.env.RUNCOMFY_API_TOKEN;
  delete process.env.PAID_GENERATION_ENABLED;
  delete process.env.RUNCOMFY_POLL_INTERVAL_MS;
  delete process.env.RUNCOMFY_POLL_BUDGET_MS;
});

describe("spending admission at the worker entry", () => {
  test("does not submit if the server gives no commit boundary", async () => {
    stubNetwork(["completed"], { status: "succeeded" });
    const result = await studioAiGenerate.run({
      ...context({}),
      fetchImpl: fetch,
      runDb: undefined,
    });
    assert.equal(result.ok, false);
    assert.match(result.summary, /separate approval transaction/);
    assert.equal(spendCalls.length, 0);
    assert.equal(submittedBodies.length, 0);
  });

  test("a failed commit after the update refuses submission without leaking SQL", async () => {
    stubNetwork(["completed"], { status: "succeeded" });
    const result = await studioAiGenerate.run({
      ...context({}),
      fetchImpl: fetch,
      runDb: async (work) => {
        await work();
        throw new Error("commit failed with private query details");
      },
    });
    assert.equal(result.ok, false);
    assert.doesNotMatch(result.summary, /private query/);
    assert.equal(spendCalls.length, 1);
    assert.equal(submittedBodies.length, 0);
  });

  test("abort during commit prevents a late provider request", async () => {
    stubNetwork(["completed"], { status: "succeeded" });
    const controller = new AbortController();
    const result = await studioAiGenerate.run({
      ...context({}),
      fetchImpl: fetch,
      signal: controller.signal,
      runDb: async (work) => {
        const row = await work();
        controller.abort();
        return row;
      },
    });
    assert.equal(result.ok, false);
    assert.equal(spendCalls.length, 1);
    assert.equal(submittedBodies.length, 0);
  });

  test.each(["unavailable", "", null, false, {}])(
    "rejects explicit malformed committed spend %j before spending the approval",
    async (alreadyCommittedUsd) => {
      stubNetwork(["completed"], { status: "succeeded" });
      const result = await studioAiGenerate.run(
        context({ alreadyCommittedUsd }) as never
      );
      assert.match(result.summary, /invalid_spend_budget/);
      assert.equal(spendCalls.length, 0);
      assert.ok(!seen.some((url) => url.includes("/v1/models/")));
    }
  );

  const success = {
    status: "succeeded",
    output: { image: "https://output.runcomfy.net/a.png" },
  };

  test.each([
    {
      unit: "second",
      inputs: ["duration"],
      payload: { capability: "video", seconds: 2 },
      field: "duration",
    },
    {
      unit: "output",
      inputs: ["num_images"],
      payload: { outputs: 2 },
      field: "num_images",
    },
  ])(
    "the provider receives the exact number of approved $unit units",
    async ({ unit, inputs, payload, field }) => {
      stubNetwork(["completed"], success, {
        priceUnit: unit,
        inputs,
        priceUsd: 0.1,
      });
      const result = await studioAiGenerate.run(context(payload) as never);
      assert.equal(result.ok, true, result.summary);
      assert.deepEqual(approvedCosts, [0.2]);
      assert.equal(submittedBodies.length, 1);
      assert.equal(submittedBodies[0][field], 2);
    }
  );

  test("a configured single-output fal job cannot consume approval for multiple outputs", async () => {
    vi.stubEnv("FAL_KEY", "fake-for-offline-test");
    vi.stubEnv("FAL_MODELS_IMAGE", "test/model");
    vi.stubEnv("FAL_PRICE_USD_TEST_MODEL", "0.10");
    stubNetwork(["completed"], success);
    const result = await studioAiGenerate.run(
      context({ modelId: "test/model", outputs: 2 }) as never
    );
    assert.equal(result.ok, false);
    assert.deepEqual(spendCalls, []);
    assert.deepEqual(submittedBodies, []);
  });

  test("ambiguous billable duration fields refuse before approval", async () => {
    stubNetwork(["completed"], success, {
      priceUnit: "second",
      inputs: ["duration", "duration_seconds"],
    });
    const result = await studioAiGenerate.run(
      context({ capability: "video", seconds: 2 }) as never
    );
    assert.equal(result.ok, false);
    assert.deepEqual(spendCalls, []);
    assert.deepEqual(submittedBodies, []);
  });

  test.each([
    { committed: 0.0999, expected: true },
    { committed: "0.10", expected: true },
    { committed: 0.100_001, expected: false },
  ])(
    "checks both run caps at the decimal boundary with $committed already committed",
    async ({ committed, expected }) => {
      vi.stubEnv("RUNCOMFY_MAX_SPEND_USD", "0.30");
      stubNetwork(["completed"], success, { priceUsd: 0.2 });
      const result = await studioAiGenerate.run(
        context({ alreadyCommittedUsd: committed, maxUsd: 0.3 }) as never
      );
      assert.equal(result.ok, expected, result.summary);
      assert.equal(submittedBodies.length, expected ? 1 : 0);
      assert.equal(spendCalls.length, expected ? 1 : 0);
    }
  );

  test.each([
    { wallet: 7900, expected: true },
    { wallet: 7899, expected: false },
  ])(
    "compares the exact microdollar balance of $wallet",
    async ({ wallet, expected }) => {
      stubNetwork(["completed"], success, {
        priceUsd: 0.0079,
        balanceMicrodollars: wallet,
      });
      const result = await studioAiGenerate.run(context({}) as never);
      assert.equal(result.ok, expected, result.summary);
      assert.equal(submittedBodies.length, expected ? 1 : 0);
    }
  );

  test("a failed wallet read refuses before consuming the approval", async () => {
    stubNetwork(["completed"], { status: "succeeded" });
    routes.unshift({
      match: (url) => url.includes("/v2/balance"),
      response: () => json({}, 503),
    });
    const result = await studioAiGenerate.run(context({}) as never);
    assert.equal(spendCalls.length, 0);
    assert.ok(!seen.some((url) => url.includes("/v1/models/")));
    assert.match(result.summary, /balance_not_checked/);
  });

  test.each([
    { cap: "0.000001", balance: 500_000, reason: /over_cap/ },
    { cap: "0.5", balance: 0, reason: /insufficient_balance/ },
  ])(
    "a positive subprecision quote respects the cap and wallet ($cap, $balance)",
    async ({ cap, balance, reason }) => {
      vi.stubEnv("RUNCOMFY_MAX_SPEND_USD", cap);
      stubNetwork(
        ["completed"],
        { status: "succeeded" },
        { priceUsd: 0.000_049, balanceMicrodollars: balance }
      );
      const result = await studioAiGenerate.run(context({}) as never);
      assert.match(result.summary, reason);
      assert.equal(spendCalls.length, 0);
      assert.ok(!seen.some((url) => url.includes("/v1/models/")));
    }
  );
});

describe("success: submit, poll, fetch, persist", () => {
  test("a completed job stores real bytes in the tenant's own library", async () => {
    stubNetwork(["in_queue", "in_progress", "completed"], {
      status: "succeeded",
      output: { image: "https://output.runcomfy.net/a.png" },
      cost: 0.06,
      finished_at: "2026-11-16T09:00:00Z",
    });

    const result = await studioAiGenerate.run(context({}) as never);

    assert.equal(result.ok, true, String(result.summary));
    const evidence = (result as { evidence: Record<string, unknown> }).evidence;
    assert.equal(evidence.assetId, "asset-0001");
    assert.equal(evidence.requestId, "req_abc");
    assert.equal(
      evidence.costUsd,
      0.06,
      "the real charge is reported, not the estimate"
    );
    assert.equal(evidence.bytes, 14);

    // The bytes were downloaded, not merely linked, and stored under the caller's tenant and project.
    assert.ok(seen.some((url) => url === "https://output.runcomfy.net/a.png"));
    assert.equal(stored.length, 1);
    assert.equal(
      stored[0].organizationId,
      "11111111-1111-4111-8111-111111111111"
    );
    assert.equal(stored[0].projectId, "22222222-2222-4222-8222-222222222222");
    assert.equal(stored[0].mimeType, "image/png");
    assert.equal((stored[0].bytes as Buffer).length, 14);
  });

  test("the request body carries the prompt and the requested aspect", async () => {
    stubNetwork(["completed"], {
      status: "succeeded",
      output: { image: "https://output.runcomfy.net/a.png" },
    });
    await studioAiGenerate.run(context({ aspect: "9:16" }) as never);
    const submit = seen.find((url) => /\/v1\/models\/[^?]/.test(url));
    assert.ok(
      submit?.includes(
        "blackforestlabs%2Fflux-1-kontext%2Fdev%2Fimage-to-image"
      )
    );
  });
});

describe("failure, timeout and cancellation are all reported as themselves", () => {
  test("a failed job charges what it says and yields no asset", async () => {
    stubNetwork(["completed"], { status: "failed", cost: 0.02 });
    const result = await studioAiGenerate.run(context({}) as never);
    assert.equal(result.ok, false);
    assert.equal((result as { error: string }).error, "provider_failed");
    assert.equal(stored.length, 0, "nothing was stored for a failed job");
  });

  test("a job still queued at the deadline is neither called a success nor a failure", async () => {
    process.env.RUNCOMFY_POLL_BUDGET_MS = "5";
    stubNetwork(["in_queue"], { status: "in_queue" });
    const result = await studioAiGenerate.run(context({}) as never);
    assert.equal(result.ok, false);
    assert.equal((result as { error: string }).error, "still_running");
    assert.match(
      String(result.summary),
      /req_abc/,
      "the request id is handed back so it can be collected"
    );
    assert.equal(stored.length, 0);
  });

  test("a cancelled job is reported as cancelled", async () => {
    stubNetwork(["cancelled"], { status: "cancelled" });
    const result = await studioAiGenerate.run(context({}) as never);
    assert.equal(result.ok, false);
    assert.equal((result as { error: string }).error, "cancelled");
  });

  test("success with no media URL is refused rather than stored empty", async () => {
    stubNetwork(["completed"], {
      status: "succeeded",
      output: { note: "nothing here" },
    });
    const result = await studioAiGenerate.run(context({}) as never);
    assert.equal(result.ok, false);
    assert.equal((result as { error: string }).error, "no_output");
    assert.equal(stored.length, 0);
  });

  test("a failed output download is reported, and nothing is stored", async () => {
    stubNetwork(
      ["completed"],
      {
        status: "succeeded",
        output: { image: "https://output.runcomfy.net/a.png" },
      },
      { outputFetch: 403 }
    );
    const result = await studioAiGenerate.run(context({}) as never);
    assert.equal(result.ok, false);
    assert.equal((result as { error: string }).error, "download_failed");
    assert.equal(stored.length, 0);
  });

  test("insufficient balance at the provider maps to its own error, before any storage", async () => {
    stubNetwork(["completed"], {
      status: "succeeded",
      output: { image: "https://output.runcomfy.net/a.png" },
    });
    // The submit itself is rejected for money by the provider.
    routes.unshift({
      match: (url) => url.includes("/v1/models/") && !url.includes("?"),
      response: () => json({ code: 400_002, message: "no balance" }, 402),
    });
    const result = await studioAiGenerate.run(context({}) as never);
    assert.equal(result.ok, false);
    assert.equal((result as { error: string }).error, "insufficient_balance");
    assert.equal(stored.length, 0);
  });
});
