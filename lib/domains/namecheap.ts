import "server-only";
import { isIPv4 } from "node:net";
import { SaxesParser } from "saxes";
import { normalizeDomain } from "./registrar";

export function clientIp() {
  const ip = process.env.NAMECHEAP_CLIENT_IP ?? "";
  if (
    !isIPv4(ip) ||
    /^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(ip)
  ) {
    throw new Error("Namecheap requires an allowlisted public IPv4 address");
  }
  return ip;
}

export function namecheapFields(raw: string) {
  const fields = raw.split("|").map((part) => part.trim());
  const [user, key] = fields;
  if (fields.length !== 2 || !user || !key || /\s/.test(user + key)) {
    throw new Error("Invalid Namecheap credential format");
  }
  return { user, key };
}

export const listRequest = {
  method: "POST" as const,
  url: () => {
    clientIp();
    return "https://api.namecheap.com/xml.response";
  },
  contentType: "application/x-www-form-urlencoded",
  body: ({ user, key }: Record<string, string>) =>
    new URLSearchParams({
      ApiUser: user,
      UserName: user,
      ApiKey: key,
      ClientIp: clientIp(),
      Command: "namecheap.domains.getList",
      PageSize: "100",
      SortBy: "EXPIREDATE",
    }).toString(),
};

// Do not surface echoed request metadata, registration contacts or raw provider errors.
export function domainRows(xml: string) {
  const reject = (): never => {
    throw new Error("Namecheap domain list was not verified");
  };
  if (!xml || xml.length > 512_000) {
    reject();
  }
  const parser = new SaxesParser();
  const stack: string[] = [];
  const domains: {
    name: string;
    expires: string;
    autoRenew: boolean | null;
    privacy?: boolean;
    expired: boolean | null;
  }[] = [];
  let found = false;
  parser.on("error", reject);
  parser.on("doctype", reject);
  parser.on("opentag", ({ name, attributes: a }) => {
    stack.push(name);
    const path = stack.join("/");
    if (
      stack.length > 12 ||
      name === "Error" ||
      (stack.length === 1 && (name !== "ApiResponse" || a.Status !== "OK"))
    ) {
      reject();
    }
    if (
      path === "ApiResponse/CommandResponse" &&
      a.Type?.toLowerCase() !== "namecheap.domains.getlist"
    ) {
      reject();
    }
    if (path === "ApiResponse/CommandResponse/DomainGetListResult") {
      if (found) {
        reject();
      }
      found = true;
    }
    if (path === "ApiResponse/CommandResponse/DomainGetListResult/Domain") {
      const domain = normalizeDomain(a.Name ?? "") ?? reject();
      if (
        !/^\d{2}\/\d{2}\/\d{4}$/.test(a.Expires ?? "") ||
        domains.length >= 100
      ) {
        reject();
      }
      domains.push({
        name: domain,
        expires: a.Expires,
        autoRenew: flag(a.AutoRenew),
        ...(a.WhoisGuard === "ENABLED"
          ? { privacy: true }
          : ["DISABLED", "NOTPRESENT"].includes(a.WhoisGuard ?? "")
            ? { privacy: false }
            : {}),
        expired: flag(a.IsExpired),
      });
    }
  });
  parser.on("closetag", () => {
    stack.pop();
  });
  parser.write(xml).close();
  if (!found) {
    reject();
  }
  return { domains };
}

function flag(value?: string) {
  return value === "true" ? true : value === "false" ? false : null;
}
