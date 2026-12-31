import "server-only";
import { createHash } from "node:crypto";
import { resolveNs, resolveTxt } from "node:dns/promises";
import { attachDomain, listProjects } from "@/lib/db/projects";
import { runConnectorOperation } from "@/lib/integrations/connectors/execute";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { getOAuthAccessToken } from "@/lib/integrations/oauth/store";
import { guardedFetch } from "@/lib/studio/outbound-guard";
import { clientIp } from "./namecheap";

function reply(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
export async function manageDomain(
  organizationId: string,
  userId: string,
  action: "LIST" | "CHALLENGE" | "LINK" | "DNS" | "INITIALIZE_DNS",
  domain: string,
  projectId?: string
) {
  if (action === "LIST") {
    try {
      clientIp();
    } catch {
      return reply({ code: "IP_REQUIRED" }, 503);
    }
    const result = await runConnectorOperation({
      workspaceId: organizationId,
      userId,
      runDb: integrationDbPhases({ organizationId, userId }),
      providerId: "namecheap",
      operationId: "list_domains",
    });
    if (!result.ok) {
      return reply(
        { code: result.code },
        result.code === "usage_limit" ? 429 : 409
      );
    }
    return reply({
      source: "namecheap",
      domains: (result.summary as { items: unknown[] }).items,
    });
  }
  const site = (await listProjects(organizationId)).find(
    (row) => row.id === projectId
  );
  if (!site) {
    return reply({ code: "SITE_NOT_FOUND" }, 404);
  }
  if (site.customDomain || site.status !== "CREATING") {
    return reply({ code: "SITE_CONFLICT" }, 409);
  }
  const host = `_zooka.${domain}`;
  if (host.length > 253) {
    return reply({ code: "INVALID_DOMAIN" }, 400);
  }
  // The TXT record must identify this workspace, site and domain together.
  const value =
    "zooka-site=" +
    createHash("sha256")
      .update(JSON.stringify([organizationId, site.id, domain]))
      .digest("hex");
  if (action === "CHALLENGE") {
    return reply({ host, value });
  }
  if (action === "INITIALIZE_DNS") {
    if (
      domain === "zooka-ai.com" ||
      domain.split(".").length !== 2 ||
      process.env.VERCEL_ENV !== "production"
    ) {
      return reply({ code: "UNSUPPORTED_ZONE" }, 409);
    }
    const { initializeDns } = await import("./initialize-dns");
    try {
      const code = await initializeDns(
        organizationId,
        userId,
        site.id,
        domain,
        value
      );
      return reply({ code }, code === "DNS_SUBMITTED" ? 202 : 409);
    } catch {
      return reply({ code: "DNS_UNCONFIRMED" }, 502);
    }
  }
  if (action === "DNS") {
    // Only add a proof in a Vercel-managed zone. Never replace an entire
    // Namecheap zone or change the delegation behind the owner's back.
    if (
      domain === "zooka-ai.com" ||
      domain.endsWith(".zooka-ai.com") ||
      domain.split(".").length !== 2
    ) {
      return reply({ code: "UNSUPPORTED_ZONE" }, 409);
    }
    const servers = await resolveNs(domain).catch(() => []);
    if (
      !servers.length ||
      !servers.every((ns) => /^ns[0-9]+\.vercel-dns\.com\.?$/i.test(ns))
    ) {
      return reply({ code: "EXTERNAL_DNS" }, 409);
    }
    const existing = await resolveTxt(host).catch(
      (err: NodeJS.ErrnoException) =>
        ["ENODATA", "ENOTFOUND"].includes(err.code ?? "") ? [] : null
    );
    if (!existing) {
      return reply({ code: "DNS_PENDING" }, 409);
    }
    if (existing.some((parts) => parts.join("") === value)) {
      return reply({ code: "DNS_VERIFIED" });
    }
    if (existing.length) {
      return reply({ code: "DNS_CONFLICT" }, 409);
    }
    const runDb = integrationDbPhases({ organizationId, userId });
    const token = await runDb(() =>
      getOAuthAccessToken(organizationId, "vercel", userId)
    );
    if (!token) {
      return reply({ code: "CONNECT_VERCEL" }, 409);
    }
    const response = await guardedFetch(
      `https://api.vercel.com/v2/domains/${domain}/records`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ type: "TXT", name: "_zooka", value, ttl: 60 }),
        signal: AbortSignal.timeout(8000),
      },
      { maxHops: 0 }
    );
    if (!response.ok) {
      return reply({ code: "DNS_UNCONFIRMED" }, 502);
    }
    return reply({ code: "DNS_SUBMITTED" }, 202);
  }
  const txt = await resolveTxt(host).catch(() => []);
  if (!txt.some((parts) => parts.join("") === value)) {
    return reply({ code: "DNS_PENDING" }, 409);
  }
  const saved = await attachDomain(site.id, organizationId, domain);
  if (!saved) {
    return reply({ code: "SITE_CONFLICT" }, 409);
  }
  return reply({
    domain,
    verified: true,
    published: false,
    certificateVerified: false,
  });
}
