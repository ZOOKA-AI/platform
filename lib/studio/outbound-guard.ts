import "server-only";

import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { Client } from "undici";

import { assessUrl } from "@/lib/browser/url-policy";

/**
 * What a self-hosted provider endpoint is allowed to reach, on every hop.
 *
 * ComfyUI takes a URL from configuration and then follows it. That is the shape of an SSRF: the first
 * request is the one an operator configured, but a redirect, a returned output URL or a DNS record can
 * point the second request at 169.254.169.254 or at the database. The browser already has a policy for
 * this; the gateway did not, and the audit said so.
 *
 * Rules, in order:
 *
 *   1. the URL must pass the same assessment the browser uses (protocol, credentials, host suffixes)
 *   2. a metadata address is refused always, with no flag and no exception
 *   3. a private or loopback address needs an explicit owner acknowledgement, because a self-hosted GPU
 *      worker on a LAN is a legitimate deployment and 10.x is also where the database lives
 *   4. redirects are not followed by fetch; each hop is assessed before it is requested
 */

const METADATA_ADDRESSES = new Set([
  "169.254.169.254", // AWS, GCP, Azure, DigitalOcean
  "169.254.170.2", // ECS task metadata
  "100.100.100.200", // Alibaba
  "fd00:ec2::254", // AWS IPv6
]);

/**
 * One canonical form for an address before any check: no IPv6 brackets, and an
 * IPv4 address embedded in IPv6 (::ffff:a.b.c.d, ::ffff:hhhh:hhhh, the expanded
 * 0:0:0:0:0:ffff:… form, ::a.b.c.d and NAT64 64:ff9b::/96) is returned as plain
 * IPv4. Without this, http://[::ffff:169.254.169.254]/ reached the metadata
 * service and http://[::1]/ reached loopback.
 */
export function normalizeAddress(address: string): string {
  let a = address.trim().toLowerCase();
  if (a.startsWith("[") && a.endsWith("]")) {
    a = a.slice(1, -1);
  }
  const zone = a.indexOf("%");
  if (zone !== -1) {
    a = a.slice(0, zone);
  }
  if (isIP(a) !== 6) {
    return a;
  }
  const embedded =
    a.match(/^(?:0{1,4}:){5}ffff:(.+)$/)?.[1] ??
    a.match(/^::ffff:(.+)$/)?.[1] ??
    a.match(/^64:ff9b::(.+)$/)?.[1] ??
    a.match(/^::((?:\d{1,3}\.){3}\d{1,3})$/)?.[1];
  if (!embedded) {
    return a;
  }
  if (isIP(embedded) === 4) {
    return embedded;
  }
  const hex = embedded.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = Number.parseInt(hex[1], 16);
    const lo = Number.parseInt(hex[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return a;
}

/** The metadata endpoints and the usual private ranges, named so a refusal can say which one. */
export function isMetadataAddress(address: string): boolean {
  const normalized = normalizeAddress(address);
  if (METADATA_ADDRESSES.has(normalized)) {
    return true;
  }
  return normalized.startsWith("169.254.");
}

export function isPrivateAddress(raw: string): boolean {
  const address = normalizeAddress(raw);
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      a === 0
    );
  }
  if (version === 6) {
    const normalized = address.toLowerCase();
    return (
      normalized === "::1" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      /^fe[89ab]/.test(normalized) || // link-local fe80::/10
      normalized.startsWith("fec0") || // deprecated site-local
      normalized === "::"
    );
  }
  return true;
}

export type GuardEnv = Record<string, string | undefined>;

/** Private networks are opt-in, and the opt-in is two deliberate settings, not one. */
export function privateAllowed(env: GuardEnv = process.env): boolean {
  if (env.COMFYUI_ALLOW_PRIVATE_NETWORK !== "1") {
    return false;
  }
  // A production deployment has no business reaching a LAN GPU worker through the app's own network.
  if (env.VERCEL_ENV === "production" || env.ZOOKA_ENV === "production") {
    return false;
  }
  return true;
}

export type GuardResult =
  | { ok: true; url: string; addresses: string[] }
  | { ok: false; reason: string; detail?: string };

/**
 * Assesses one URL, resolving it, because a hostname is a promise the operator does not control.
 */
export async function assessOutbound(
  raw: string,
  options: {
    env?: GuardEnv;
    resolve?: (hostname: string) => Promise<string[]>;
  } = {}
): Promise<GuardResult> {
  const env = options.env ?? process.env;

  // The browser's policy covers protocol, credentials, blocked suffixes and DNS, and it is reused rather
  // than re-implemented so the two cannot drift apart.
  const base = await assessUrl(raw, { resolve: options.resolve });
  const rawHost = (() => {
    try {
      return new URL(raw).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();

  // An IP-literal host is judged on its canonical form first, independently of the browser policy.
  const hostAddress = normalizeAddress(rawHost);
  if (isIP(hostAddress) !== 0) {
    if (isMetadataAddress(hostAddress)) {
      return { ok: false, reason: "metadata_endpoint", detail: hostAddress };
    }
    if (isPrivateAddress(hostAddress) && !privateAllowed(env)) {
      return { ok: false, reason: "private_address", detail: hostAddress };
    }
  }

  const addresses = base.ok
    ? base.addresses
    : base.reason
      ? await safeResolve(raw, options.resolve)
      : [];
  for (const address of addresses) {
    if (isMetadataAddress(address) || isMetadataAddress(rawHost)) {
      return { ok: false, reason: "metadata_endpoint", detail: address };
    }
  }

  // Defence in depth: every resolved address is re-checked here, whatever the browser policy said.
  if (!privateAllowed(env) && addresses.some((a) => isPrivateAddress(a))) {
    return {
      ok: false,
      reason: "private_address",
      detail: addresses.find((a) => isPrivateAddress(a)),
    };
  }

  if (base.ok) {
    return { ok: true, url: base.url, addresses: base.addresses };
  }

  // The browser policy refuses private and loopback hosts outright. A self-hosted worker may legitimately
  // live there, so that specific refusal is re-considered under the acknowledgement.
  const reconsider =
    base.reason === "private_address" || base.reason === "host_not_allowed";
  if (
    reconsider &&
    privateAllowed(env) &&
    addresses.length > 0 &&
    addresses.every((a) => !isMetadataAddress(a))
  ) {
    return { ok: true, url: new URL(raw.trim()).href, addresses };
  }
  return { ok: false, reason: base.reason, detail: base.detail };
}

async function safeResolve(
  raw: string,
  resolve?: (hostname: string) => Promise<string[]>
): Promise<string[]> {
  try {
    const hostname = new URL(raw).hostname;
    if (isIP(hostname) !== 0) {
      return [hostname];
    }
    const resolver =
      resolve ??
      (async (name: string) =>
        (await lookup(name, { all: true, verbatim: true })).map(
          (r) => r.address
        ));
    return await resolver(hostname);
  } catch {
    return [];
  }
}

/**
 * A dispatcher whose only DNS answer is the set of addresses that just passed
 * assessOutbound. fetch would otherwise resolve the hostname a second time, and a
 * hostile DNS server could answer the check with a public address and the
 * connection with 169.254.169.254 or 10.x (DNS rebinding / TOCTOU). The Host
 * header and TLS SNI still carry the original hostname, so certificates verify.
 */
export function pinnedDispatcher(addresses: string[], target: URL): Client {
  const { hostname, origin } = target;
  const vetted: LookupAddress[] = addresses.map((address) => {
    const canonical = normalizeAddress(address);
    return { address: canonical, family: isIP(canonical) === 6 ? 6 : 4 };
  });
  // One Client per approved origin, never a multi-origin pool.
  return new Client(origin, {
    connect: {
      lookup: (
        requestedHost: string,
        opts: { all?: boolean },
        callback: (...args: unknown[]) => void
      ) => {
        if (requestedHost !== hostname) {
          return callback(new Error("outbound_blocked:host_mismatch"));
        }
        if (vetted.length === 0) {
          return callback(new Error("outbound_blocked:no_vetted_address"));
        }
        if (opts?.all) {
          return callback(null, vetted);
        }
        return callback(null, vetted[0].address, vetted[0].family);
      },
    } as never,
  });
}

// Rebuild the transport URL from the approved authority. Assign the resource
// as path and query data so even a path beginning with // cannot select a host.
function transportTarget(approved: string): URL {
  const source = new URL(approved);
  source.hash = "";
  const host = domainToASCII(source.hostname);
  if (
    !host ||
    host !== source.hostname ||
    (source.protocol !== "https:" && source.protocol !== "http:") ||
    source.username ||
    source.password ||
    source.port === "0"
  ) {
    throw new OutboundBlocked("invalid_authority", approved);
  }
  const scheme = source.protocol === "https:" ? "https" : "http";
  const target = new URL(`${scheme}://${host}/`);
  target.port = source.port;
  target.pathname = source.pathname;
  target.search = source.search || (source.href.endsWith("?") ? "?" : "");
  if (target.href !== source.href) {
    throw new OutboundBlocked("target_mismatch", approved);
  }
  return target;
}

export async function guardedFetch(
  raw: string,
  init: RequestInit = {},
  options: {
    env?: GuardEnv;
    fetchImpl?: typeof fetch;
    maxHops?: number;
    resolve?: (hostname: string) => Promise<string[]>;
  } = {}
): Promise<Response> {
  // Resolved at call time so tests and instrumentation that wrap globalThis.fetch still apply;
  // Node's fetch accepts the pinned undici dispatcher below.
  const doFetch =
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const maxHops = options.maxHops ?? 3;
  let current = raw;
  let method = init.method ?? "GET";
  let body = init.body;
  // Validate and send one snapshot, even when the caller supplied getters
  // or mutable headers. Preserve plain header records for provider adapters.
  let hopInit = { ...init };
  if (hopInit.headers) {
    hopInit.headers =
      Symbol.iterator in hopInit.headers
        ? new Headers(hopInit.headers)
        : { ...hopInit.headers };
  }

  for (let hop = 0; hop <= maxHops; hop += 1) {
    const verdict = await assessOutbound(current, options);
    if (!verdict.ok) {
      throw new OutboundBlocked(verdict.reason, current, verdict.detail);
    }

    // Send only the canonical URL approved for this hop. Neither the caller nor
    // a redirect can supply a different Host header for the pinned connection.
    const target = transportTarget(verdict.url);
    if (new Headers(hopInit.headers).has("host")) {
      throw new OutboundBlocked("invalid_authority", current);
    }
    const dispatcher = pinnedDispatcher(verdict.addresses, target);
    let response: Response;
    try {
      response = await doFetch(target.href, {
        ...hopInit,
        method,
        body,
        redirect: "manual",
        dispatcher,
      } as RequestInit);
    } finally {
      dispatcher.close().catch(() => undefined);
    }

    if (response.status < 300 || response.status >= 400) {
      return response;
    }

    const location = response.headers.get("location");
    if (!location) {
      return response;
    }

    // 303, and 301/302 on POST, become a GET without a body, which is what the client would have done.
    const next = new URL(location, target);
    if (
      response.status === 303 ||
      ((response.status === 301 || response.status === 302) &&
        method !== "GET" &&
        method !== "HEAD")
    ) {
      method = "GET";
      body = undefined;
    }
    if (next.origin !== target.origin) {
      if (body != null || !["GET", "HEAD"].includes(method.toUpperCase())) {
        throw new OutboundBlocked("cross_origin_replay", current);
      }
      // Forward cancellation, never credentials, custom API headers or referrer to a new origin.
      hopInit = {
        signal: init.signal,
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
      };
    }
    current = next.href;
  }
  throw new OutboundBlocked("too_many_redirects", raw);
}

export class OutboundBlocked extends Error {
  reason: string;
  url: string;
  detail: string | undefined;
  constructor(reason: string, url: string, detail?: string) {
    super(`outbound_blocked:${reason}`);
    this.reason = reason;
    this.url = url;
    this.detail = detail;
    this.name = "OutboundBlocked";
  }
}
