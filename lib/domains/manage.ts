import "server-only";
import { createHash } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { attachDomain, listProjects } from "@/lib/db/projects";
import { runConnectorOperation } from "@/lib/integrations/connectors/execute";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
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
  action: "LIST" | "CHALLENGE" | "LINK",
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
