import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  assessOutbound,
  guardedFetch,
  isMetadataAddress,
  isPrivateAddress,
} from "@/lib/studio/outbound-guard";

/**
 * The SSRF surface of a self-hosted provider, tested as an attacker would approach it.
 *
 * The audit's finding: only the configured endpoint was ever considered, so a redirect or a returned
 * output URL could point the second request anywhere inside the network.
 */

const publicResolve = async () => ["93.184.216.34"];
const metadataResolve = async () => ["169.254.169.254"];

describe("address classification", () => {
  test("cloud metadata is named, on every provider that has one", () => {
    for (const address of [
      "169.254.169.254",
      "169.254.170.2",
      "100.100.100.200",
      "fd00:ec2::254",
    ]) {
      assert.equal(isMetadataAddress(address), true, address);
    }
    assert.equal(isMetadataAddress("93.184.216.34"), false);
  });

  test("private and loopback ranges are recognised", () => {
    for (const address of [
      "10.0.0.5",
      "127.0.0.1",
      "172.16.4.2",
      "192.168.1.10",
      "::1",
      "fd12::1",
    ]) {
      assert.equal(isPrivateAddress(address), true, address);
    }
    assert.equal(isPrivateAddress("93.184.216.34"), false);
  });
});

describe("assessing an endpoint", () => {
  test("a public endpoint is allowed", async () => {
    const verdict = await assessOutbound(
      "https://gpu.example.com:8188/system_stats",
      {
        env: {},
        resolve: publicResolve,
      }
    );
    assert.equal(verdict.ok, true);
  });

  test("the metadata service is refused even with the private-network flag on", async () => {
    const verdict = await assessOutbound(
      "http://169.254.169.254/latest/meta-data/",
      {
        env: { COMFYUI_ALLOW_PRIVATE_NETWORK: "1" },
        resolve: metadataResolve,
      }
    );
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reason, "metadata_endpoint");
  });

  test("a hostname that resolves to the metadata service is refused", async () => {
    const verdict = await assessOutbound("https://innocent.example.com/", {
      env: { COMFYUI_ALLOW_PRIVATE_NETWORK: "1" },
      resolve: metadataResolve,
    });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reason, "metadata_endpoint");
  });

  test("a LAN worker is refused by default", async () => {
    const verdict = await assessOutbound("http://192.168.1.50:8188/", {
      env: {},
      resolve: publicResolve,
    });
    assert.equal(verdict.ok, false);
  });

  test("a LAN worker is allowed only with the explicit acknowledgement", async () => {
    const allowed = await assessOutbound("http://192.168.1.50:8188/", {
      env: { COMFYUI_ALLOW_PRIVATE_NETWORK: "1" },
      resolve: publicResolve,
    });
    assert.equal(allowed.ok, true);

    const inProduction = await assessOutbound("http://192.168.1.50:8188/", {
      env: { COMFYUI_ALLOW_PRIVATE_NETWORK: "1", VERCEL_ENV: "production" },
      resolve: publicResolve,
    });
    assert.equal(inProduction.ok, false);
  });

  test("a file URL is refused", async () => {
    const verdict = await assessOutbound("file:///etc/passwd", {
      env: {},
      resolve: publicResolve,
    });
    assert.equal(verdict.ok, false);
  });
});

describe("fetching with redirects", () => {
  test("path data stays under the approved origin and preserves signed queries", async () => {
    const url =
      "https://gpu.example.com:8443//other.example.com/a%2Fb?item=a%20b&item=2";
    const fetchImpl: typeof fetch = async (input) => {
      assert.equal(String(input), url);
      return new Response("ok");
    };
    await guardedFetch(url, {}, { env: {}, resolve: publicResolve, fetchImpl });
  });

  test("port zero is refused before dispatch", async () => {
    const fetchImpl = vi.fn(async () => new Response("unexpected"));
    await assert.rejects(
      guardedFetch(
        "https://gpu.example.com:0/",
        {},
        { env: {}, resolve: publicResolve, fetchImpl }
      ),
      /outbound_blocked:invalid_authority/
    );
    assert.equal(fetchImpl.mock.calls.length, 0);
  });

  test("only the canonical URL approved for each hop reaches the transport", async () => {
    const requested: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      requested.push(String(input));
      return requested.length === 1
        ? new Response(null, {
            status: 302,
            headers: { location: "../result?q=1#private" },
          })
        : new Response("ok");
    };
    await guardedFetch(
      "https://GPU.example.com:443/worker/./prompt#private",
      {},
      { env: {}, resolve: publicResolve, fetchImpl }
    );
    assert.deepEqual(requested, [
      "https://gpu.example.com/worker/prompt",
      "https://gpu.example.com/result?q=1",
    ]);
  });

  test("a Host header cannot override the approved authority", async () => {
    const fetchImpl = vi.fn(async () => new Response("unexpected"));
    await assert.rejects(
      guardedFetch(
        "https://gpu.example.com/prompt",
        { headers: { Host: "other.example.com" } },
        { env: {}, resolve: publicResolve, fetchImpl }
      ),
      /outbound_blocked:invalid_authority/
    );
    assert.equal(fetchImpl.mock.calls.length, 0);
  });

  test("the transport uses the same header snapshot as the guard", async () => {
    const headers = new Headers({ "x-qa-scope": "first" });
    const resolve = () => {
      headers.set("x-qa-scope", "changed");
      return publicResolve();
    };
    const fetchImpl: typeof fetch = async (_url, init) => {
      assert.equal(new Headers(init?.headers).get("x-qa-scope"), "first");
      return new Response("ok");
    };
    await guardedFetch(
      "https://gpu.example.com/prompt",
      { headers },
      { env: {}, resolve, fetchImpl }
    );
  });

  test("a redirect to the metadata service is refused before it is requested", async () => {
    const requested: string[] = [];
    const fetchImpl = (async (url: string) => {
      requested.push(url);
      if (url.includes("/prompt")) {
        return Response.redirect(
          "http://169.254.169.254/latest/meta-data/",
          302
        );
      }
      return new Response("ok", { status: 200 });
    }) as unknown as typeof fetch;

    await assert.rejects(
      () =>
        guardedFetch(
          "https://gpu.example.com/prompt",
          {},
          { env: {}, fetchImpl, resolve: publicResolve }
        ),
      /outbound_blocked:metadata_endpoint/
    );
    // The first hop happened; the redirect target was never contacted.
    assert.deepEqual(requested, ["https://gpu.example.com/prompt"]);
  });

  test("a redirect to another public host is followed, with a GET", async () => {
    const seen: Array<{ url: string; method: string }> = [];
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      seen.push({ url, method: String(init.method ?? "GET") });
      if (url.endsWith("/prompt")) {
        return Response.redirect("https://other.example.com/result", 303);
      }
      return new Response("done", { status: 200 });
    }) as unknown as typeof fetch;

    const response = await guardedFetch(
      "https://gpu.example.com/prompt",
      { method: "POST", body: "{}" },
      { env: {}, fetchImpl, resolve: publicResolve }
    );
    assert.equal(response.status, 200);
    assert.equal(seen.length, 2);
    assert.equal(seen[1].method, "GET");
  });

  test("an endless redirect loop stops instead of running forever", async () => {
    let hops = 0;
    const fetchImpl = (async () => {
      hops += 1;
      return Response.redirect("https://gpu.example.com/again", 307);
    }) as unknown as typeof fetch;

    await assert.rejects(
      () =>
        guardedFetch(
          "https://gpu.example.com/start",
          {},
          { env: {}, fetchImpl, resolve: publicResolve }
        ),
      /too_many_redirects/
    );
    assert.ok(hops <= 4);
  });

  test("cross-origin reads drop even provider-specific headers; same-origin reads retain them", async () => {
    const seen: RequestInit[] = [];
    const locations = ["/same", "https://cdn.example.com/result", "/final"];
    const fetchImpl: typeof fetch = async (_url, init = {}) => {
      seen.push(init);
      const location = locations.shift();
      return location
        ? Response.redirect(new URL(location, String(_url)), 302)
        : new Response("ok");
    };
    await guardedFetch(
      "https://gpu.example.com/start",
      { headers: { "x-qa-scope": "fixture" } },
      { env: {}, fetchImpl, resolve: publicResolve }
    );
    assert.deepEqual(
      seen.map((step) => new Headers(step.headers).get("x-qa-scope")),
      ["fixture", "fixture", null, null]
    );
    assert.equal(seen[2].credentials, "omit");
  });

  test("does not replay a mutation on a different origin", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls++;
      return Response.redirect("https://cdn.example.com/result", 307);
    };
    await assert.rejects(
      guardedFetch(
        "https://gpu.example.com/start",
        { method: "POST", body: "fixture" },
        { env: {}, fetchImpl, resolve: publicResolve }
      ),
      /outbound_blocked:cross_origin_replay/
    );
    assert.equal(calls, 1);
  });
});

describe("SSRF hardening: IPv6 literals and IPv4 embedded in IPv6", () => {
  const publicResolve = async () => ["93.184.216.34"];
  test("embedded IPv4 is normalised before every check", async () => {
    const { normalizeAddress, isMetadataAddress, isPrivateAddress } =
      await import("@/lib/studio/outbound-guard");
    assert.equal(
      normalizeAddress("[::ffff:169.254.169.254]"),
      "169.254.169.254"
    );
    assert.equal(normalizeAddress("::ffff:a9fe:a9fe"), "169.254.169.254");
    assert.equal(normalizeAddress("0:0:0:0:0:ffff:7f00:1"), "127.0.0.1");
    assert.equal(normalizeAddress("64:ff9b::a9fe:a9fe"), "169.254.169.254");
    assert.equal(isMetadataAddress("::ffff:a9fe:a9fe"), true);
    for (const a of [
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::1",
      "fe80::1",
      "febf::1",
      "fc00::1",
      "::ffff:10.0.0.5",
    ]) {
      assert.equal(isPrivateAddress(a), true, a);
    }
    assert.equal(isPrivateAddress("2606:4700::1111"), false);
  });

  test("IPv6-literal metadata and loopback hosts are refused", async () => {
    const { assessOutbound } = await import("@/lib/studio/outbound-guard");
    for (const url of [
      "http://[::ffff:169.254.169.254]/",
      "http://[::ffff:a9fe:a9fe]/latest",
      "http://[64:ff9b::a9fe:a9fe]/",
    ]) {
      const v = await assessOutbound(url, { env: {}, resolve: publicResolve });
      assert.equal(v.ok, false, url);
      if (!v.ok) {
        assert.equal(v.reason, "metadata_endpoint", url);
      }
    }
    for (const url of [
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[fe80::1]/",
    ]) {
      const v = await assessOutbound(url, { env: {}, resolve: publicResolve });
      assert.equal(v.ok, false, url);
    }
  });

  test("a hostname resolving to a private address is refused even if another check missed it", async () => {
    const { assessOutbound } = await import("@/lib/studio/outbound-guard");
    const v = await assessOutbound("https://rebind.example.com/", {
      env: {},
      resolve: async () => ["::ffff:10.0.0.7"],
    });
    assert.equal(v.ok, false);
  });

  test("the metadata service stays refused even with the private-network acknowledgement", async () => {
    const { assessOutbound } = await import("@/lib/studio/outbound-guard");
    const env = { COMFYUI_ALLOW_PRIVATE_NETWORK: "1" };
    const v = await assessOutbound("http://[::ffff:169.254.169.254]/", {
      env,
      resolve: publicResolve,
    });
    assert.equal(v.ok, false);
  });
});

describe("DNS rebinding: the connection uses the address that passed the check", () => {
  test("a real request goes to the vetted address, never to a second DNS answer", async () => {
    const http = await import("node:http");
    const server = http.createServer((req, res) =>
      res.end(`host=${req.headers.host}`)
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as { port: number }).port;
    try {
      // "pinned.invalid" does not exist in real DNS. It can only reach the local server
      // if the connection uses the address the guard vetted, which proves pinning.
      const env = { COMFYUI_ALLOW_PRIVATE_NETWORK: "1" };
      const res = await guardedFetch(
        `http://pinned.invalid:${port}/`,
        {},
        { env, resolve: async () => ["127.0.0.1"] }
      );
      assert.equal(await res.text(), `host=pinned.invalid:${port}`);
    } finally {
      server.close();
    }
  });

  test("a resolver that answers public then private is refused on the private answer", async () => {
    let calls = 0;
    const rebinding = async () =>
      calls++ === 0 ? ["93.184.216.34"] : ["169.254.169.254"];
    const fetchImpl = vi.fn(async () =>
      Response.redirect("https://rebind.example.com/next", 302)
    );
    await assert.rejects(
      guardedFetch(
        "https://rebind.example.com/",
        {},
        {
          env: {},
          resolve: rebinding,
          fetchImpl: fetchImpl as unknown as typeof fetch,
        }
      ),
      /metadata_endpoint/
    );
  });

  test("every request carries a dispatcher pinned to the vetted address", async () => {
    const seen: unknown[] = [];
    const fetchImpl = vi.fn(
      async (_u: unknown, init: { dispatcher?: unknown }) => {
        seen.push(init.dispatcher);
        return new Response("ok");
      }
    );
    await guardedFetch(
      "https://example.com/",
      {},
      {
        env: {},
        resolve: async () => ["93.184.216.34"],
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }
    );
    assert.ok(seen[0], "dispatcher missing");
  });
});
