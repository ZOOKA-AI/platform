import "server-only";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { SaxesParser } from "saxes";
import { guardedFetch } from "@/lib/studio/outbound-guard";
import { clientIp } from "./namecheap";
import { normalizeDomain } from "./registrar";

type Operation = "TEST_REGISTER" | "TEST_RENEW";
export function sandboxDomain(workspace: string) {
  if (
    process.env.NODE_ENV === "production" ||
    process.env.VERCEL ||
    !workspace ||
    workspace !== process.env.NAMECHEAP_SANDBOX_WORKSPACE ||
    !process.env.NAMECHEAP_SANDBOX_USER ||
    !process.env.NAMECHEAP_SANDBOX_KEY
  ) {
    return null;
  }
  const domain = normalizeDomain(process.env.NAMECHEAP_SANDBOX_DOMAIN ?? "");
  return domain && /^[a-z0-9][a-z0-9-]*\.(com|net|org)$/.test(domain)
    ? domain
    : null;
}

function orderConfirmed(xml: string, domain: string, register: boolean) {
  const parser = new SaxesParser();
  const stack: string[] = [];
  let confirmed = false;
  const reject = (): never => {
    throw new Error("Unconfirmed sandbox order");
  };
  if (xml.length > 64_000) {
    reject();
  }
  parser.on("doctype", reject);
  parser.on("error", reject);
  parser.on("opentag", ({ name, attributes: a }) => {
    stack.push(name);
    const path = stack.join("/");
    if (
      name === "Error" ||
      stack.length > 10 ||
      (stack.length === 1 && (name !== "ApiResponse" || a.Status !== "OK"))
    ) {
      reject();
    }
    if (
      path === "ApiResponse/CommandResponse" &&
      a.Type?.toLowerCase() !==
        (register ? "namecheap.domains.create" : "namecheap.domains.renew")
    ) {
      reject();
    }
    if (
      path ===
      "ApiResponse/CommandResponse/" +
        (register ? "DomainCreateResult" : "DomainRenewResult")
    ) {
      if (
        confirmed ||
        a[register ? "Domain" : "DomainName"]?.toLowerCase() !== domain ||
        a[register ? "Registered" : "Renew"] !== "true" ||
        !/^[1-9]\d*$/.test(a.OrderID ?? "")
      ) {
        reject();
      }
      confirmed = true;
    }
  });
  parser.on("closetag", () => {
    stack.pop();
  });
  parser.write(xml).close();
  return confirmed;
}

// One local test workspace, one explicit domain, one attempt per operation.
// No tenant production key, selectable URL, billing call or automatic replay.
export async function sandboxOrder(
  workspace: string,
  action: Operation,
  domain: string
) {
  const reply = (status: number, code: string) =>
    Response.json(
      { sandbox: true, code, purchased: false },
      { status, headers: { "Cache-Control": "no-store" } }
    );
  if (domain !== sandboxDomain(workspace)) {
    return reply(403, "SANDBOX_DISABLED");
  }
  const register = action === "TEST_REGISTER";
  const user = process.env.NAMECHEAP_SANDBOX_USER ?? "";
  const body = new URLSearchParams({
    ApiUser: user,
    UserName: user,
    ApiKey: process.env.NAMECHEAP_SANDBOX_KEY ?? "",
    ClientIp: clientIp(),
    Command: register ? "namecheap.domains.create" : "namecheap.domains.renew",
    DomainName: domain,
    Years: "1",
  });
  if (register) {
    const fixture = {
      FirstName: "Sandbox",
      LastName: "Tester",
      Address1: "123 Example Street",
      City: "Seattle",
      StateProvince: "WA",
      PostalCode: "98101",
      Country: "US",
      Phone: "+1.2065550100",
      EmailAddress: "sandbox@example.com",
    };
    for (const role of ["Registrant", "Admin", "Tech", "AuxBilling"]) {
      for (const [key, value] of Object.entries(fixture)) {
        body.set(role + key, value);
      }
    }
  }
  const directory = ".zooka-sandbox";
  const id = createHash("sha256")
    .update(JSON.stringify([workspace, action, domain]))
    .digest("hex");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = `${directory}/${id}`;
  try {
    await writeFile(path, "PENDING", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      return reply(409, "REVIEW_REQUIRED");
    }
    throw error;
  }
  try {
    const response = await guardedFetch(
      "https://api.sandbox.namecheap.com/xml.response",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/xml",
        },
        body: body.toString(),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      },
      { env: { ...process.env, COMFYUI_ALLOW_PRIVATE_NETWORK: "0" } }
    );
    if (
      response.ok &&
      orderConfirmed(await response.text(), domain, register)
    ) {
      await writeFile(path, "SANDBOX_CONFIRMED");
      return reply(200, "SANDBOX_CONFIRMED");
    }
  } catch {
    /* Ambiguous result. Keep the attempt locked for reconciliation. */
  }
  return reply(502, "REVIEW_REQUIRED");
}
