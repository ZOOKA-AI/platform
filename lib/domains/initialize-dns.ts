import "server-only";
import { isIPv4 } from "node:net";
import { z } from "zod";
import { loadSite } from "@/lib/db/projects";
import { getIntegrationTokens } from "@/lib/integrations/catalog";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { getOAuthAccessToken } from "@/lib/integrations/oauth/store";
import { guardedFetch } from "@/lib/studio/outbound-guard";
import { registrarNodes } from "./commerce";
import { clientIp, listRequest, namecheapFields } from "./namecheap";

// setHosts replaces the zone. This operation is exclusively for an empty,
// newly purchased zone. Do not reconstruct existing mail, CAA or other records.
export async function initializeDns(
  org: string,
  userId: string,
  site: string,
  domain: string,
  proof: string
) {
  const saved = await loadSite(org, site);
  const deployed = z
    .object({
      project: z.string().regex(/^prj_[\w-]+$/),
      deployment: z.string().regex(/^dpl_[\w-]+$/),
    })
    .safeParse(saved?.state);
  if (!deployed.success) {
    return "DEPLOY_FIRST";
  }
  if (saved?.registered !== domain) {
    return "NEW_REGISTRATION_REQUIRED";
  }
  const runDb = integrationDbPhases({ organizationId: org, userId });
  const token = await runDb(() => getOAuthAccessToken(org, "vercel", userId));
  if (!token) {
    return "CONNECT_VERCEL";
  }
  const auth = await runDb(() =>
    getIntegrationTokens(org, "namecheap", userId)
  );
  if (!auth?.accessToken) {
    return "CONNECT_NAMECHEAP";
  }
  const { user, key } = namecheapFields(auth.accessToken);
  const { project, deployment } = deployed.data;
  const get = async (path: string) => {
    const response = await guardedFetch(
      `https://api.vercel.com${path}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      },
      { maxHops: 0 }
    );
    if (!response.ok) {
      throw new Error("Vercel read failed");
    }
    return response.json();
  };
  const info = await get(`/v13/deployments/${deployment}`);
  if (
    info.id !== deployment ||
    info.projectId !== project ||
    info.readyState !== "READY"
  ) {
    return "DEPLOY_FIRST";
  }
  const config = await get(`/v6/domains/${domain}/config?projectId=${project}`);
  const target = config.recommendedIPv4?.find(
    (entry: { rank: number }) => entry.rank === 1
  )?.value?.[0];
  if (typeof target !== "string" || !isIPv4(target)) {
    return "NO_ROUTING_TARGET";
  }
  const [SLD, TLD] = domain.split(".");
  const hosts = async (
    command: string,
    records: Record<string, string> = {}
  ) => {
    const cmd = `namecheap.domains.dns.${command}`;
    const r = await guardedFetch(
      listRequest.url(),
      {
        method: "POST",
        headers: { "Content-Type": listRequest.contentType },
        body: new URLSearchParams({
          ApiUser: user,
          UserName: user,
          ApiKey: key,
          ClientIp: clientIp(),
          Command: cmd,
          SLD,
          TLD,
          ...records,
        }).toString(),
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      },
      { maxHops: 0 }
    );
    if (!r.ok) {
      throw new Error("Unconfirmed DNS");
    }
    return registrarNodes(await r.text(), cmd);
  };
  const records = await hosts("getHosts");
  if (
    records.length !== 1 ||
    records[0].path !== "DomainDNSGetHostsResult" ||
    records[0].attrs.Domain?.toLowerCase() !== domain ||
    records[0].attrs.IsUsingOurDNS !== "true"
  ) {
    return "DNS_CONFLICT";
  }
  const result = await hosts("setHosts", {
    HostName1: "@",
    RecordType1: "A",
    Address1: target,
    TTL1: "300",
    HostName2: "_zooka",
    RecordType2: "TXT",
    Address2: proof,
    TTL2: "300",
  });
  if (
    !result.some(
      (n) =>
        n.path === "DomainDNSSetHostsResult" &&
        n.attrs.Domain?.toLowerCase() === domain &&
        n.attrs.IsSuccess === "true"
    )
  ) {
    return "DNS_UNCONFIRMED";
  }
  const confirmed = await hosts("getHosts");
  const matches = (name: string, type: string, value: string) =>
    confirmed.some(
      (n) =>
        n.path.toLowerCase() === "domaindnsgethostsresult/host" &&
        n.attrs.Name === name &&
        n.attrs.Type === type &&
        n.attrs.Address === value
    );
  return matches("@", "A", target) && matches("_zooka", "TXT", proof)
    ? "DNS_SUBMITTED"
    : "DNS_UNCONFIRMED";
}
