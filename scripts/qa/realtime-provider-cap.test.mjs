import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { verifyProviderCap } from "./realtime-provider-cap.mjs";

const cfg = {
  projectId: "proj_fixture",
  keyId: "key_fixture",
  adminKey: "fixture-only",
  maxCents: 500,
};
const now = 1_700_000_000_000;
const good = {
  id: cfg.keyId,
  object: "organization.project.api_key",
  status: "active",
  owner_project_access: "active",
  deleted_at: null,
  expires_at: null,
  spend_limit: {
    currency: "USD",
    interval: "month",
    threshold_amount: 400,
    enforcement: { status: "inactive" },
  },
};

const cases = [
  ["configured cap", good, 200, true, undefined],
  [
    "missing cap",
    { ...good, spend_limit: null },
    200,
    false,
    "hard_cap_missing_or_invalid",
  ],
  [
    "cap too large",
    { ...good, spend_limit: { ...good.spend_limit, threshold_amount: 501 } },
    200,
    false,
    "hard_cap_above_approved_limit",
  ],
  [
    "cap reached",
    {
      ...good,
      spend_limit: {
        ...good.spend_limit,
        enforcement: { status: "enforcing" },
      },
    },
    200,
    false,
    "provider_cap_reached",
  ],
  [
    "unknown enforcement",
    { ...good, spend_limit: { ...good.spend_limit, enforcement: {} } },
    200,
    false,
    "enforcement_state_unknown",
  ],
  ["wrong key", { ...good, id: "other" }, 200, false, "key_unavailable"],
  [
    "inactive key",
    { ...good, status: "inactive" },
    200,
    false,
    "key_unavailable",
  ],
  [
    "removed access",
    { ...good, owner_project_access: "inactive" },
    200,
    false,
    "key_unavailable",
  ],
  [
    "expired key",
    { ...good, expires_at: now / 1000 },
    200,
    false,
    "key_unavailable",
  ],
  [
    "deleted key",
    { ...good, deleted_at: now / 1000 },
    200,
    false,
    "key_unavailable",
  ],
  [
    "wrong currency",
    { ...good, spend_limit: { ...good.spend_limit, currency: "EUR" } },
    200,
    false,
    "hard_cap_missing_or_invalid",
  ],
  [
    "fractional cap",
    { ...good, spend_limit: { ...good.spend_limit, threshold_amount: 1.5 } },
    200,
    false,
    "hard_cap_missing_or_invalid",
  ],
  ["admin denied", {}, 403, false, "provider_metadata_unavailable"],
  ["provider unavailable", {}, 503, false, "provider_metadata_unavailable"],
];

for (const [name, body, status, ok, reason] of cases) {
  test(name, async () => {
    let requests = 0;
    const server = createServer((req, res) => {
      requests++;
      assert.equal(req.method, "GET");
      assert.equal(
        req.url,
        `/v1/organization/projects/${cfg.projectId}/api_keys/${cfg.keyId}`
      );
      assert.equal(req.headers.authorization, "Bearer fixture-only");
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const result = await verifyProviderCap(
        cfg,
        (url, init) => {
          const u = new URL(url);
          assert.equal(u.origin, "https://api.openai.com");
          return fetch(
            `http://127.0.0.1:${server.address().port}${u.pathname}`,
            init
          );
        },
        now
      );
      assert.equal(result.ok, ok);
      assert.equal(result.reason, reason);
      assert.equal(requests, 1);
      if (ok) {
        assert.equal(result.scope, "key_cap_configuration_only");
      }
      assert.equal(JSON.stringify(result).includes(cfg.adminKey), false);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
}

test("missing approved budget blocks before any HTTP", async () => {
  let called = false;
  const result = await verifyProviderCap(
    { ...cfg, maxCents: Number.NaN },
    () => {
      called = true;
    }
  );
  assert.equal(result.reason, "configuration_invalid");
  assert.equal(called, false);
});

test("network failure stays closed", async () => {
  const result = await verifyProviderCap(cfg, async () => {
    throw new Error("sensitive fixture");
  });
  assert.deepEqual(result, {
    ok: false,
    reason: "provider_metadata_unavailable",
  });
});
