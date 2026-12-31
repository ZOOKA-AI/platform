import "server-only";
import { SaxesParser } from "saxes";
import { z } from "zod";
import { claimOffer, loadSite, receipt, storeOffer } from "@/lib/db/projects";
import { getIntegrationTokens } from "@/lib/integrations/catalog";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { guardedFetch } from "@/lib/studio/outbound-guard";
import {
  clientIp,
  domainRows,
  listRequest,
  namecheapFields,
} from "./namecheap";

const contactValue = z.string().trim().min(1).max(50);
const contact = z
  .object({
    FirstName: contactValue,
    LastName: contactValue,
    Address1: z.string().trim().min(1).max(255),
    City: contactValue,
    StateProvince: contactValue,
    PostalCode: contactValue,
    Country: z.string().regex(/^[A-Z]{2}$/),
    Phone: z.string().regex(/^\+\d{1,3}\.\d{4,14}$/),
    EmailAddress: z.string().email().max(255),
  })
  .strict();
const product = z
  .object({
    domain: z
      .string()
      .regex(/^(?!xn--)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(com|net|org)$/),
    years: z.union([z.literal(1), z.literal(2), z.literal(10)]).default(1),
    operation: z.enum(["REGISTER", "RENEW"]),
    site: z.string().uuid(),
  })
  .strict();
const offer = product.extend({
  price: z.string(),
  icannFee: z.string(),
  account: z.string(),
  owner: z.string(),
  expires: z.number().int(),
  term: z.string(),
  id: z.string().uuid(),
});
export const orderInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("PRICE"), product }).strict(),
  z
    .object({
      action: z.literal("CONFIRM_ORDER"),
      offer,
      confirmDomain: z.string(),
      acceptRealCharge: z.literal(true),
      contact: contact.optional(),
    })
    .strict(),
]);

export function registrarNodes(xml: string, command: string) {
  const reject = (): never => {
    throw new Error("Unconfirmed registrar response");
  };
  if (xml.length > 512_000) {
    reject();
  }
  const parser = new SaxesParser();
  const path: string[] = [];
  const nodes: { path: string; attrs: Record<string, string> }[] = [];
  parser.on("doctype", reject);
  parser.on("error", reject);
  parser.on("opentag", ({ name, attributes }) => {
    path.push(name);
    if (
      path.length > 12 ||
      name === "Error" ||
      (path.length === 1 &&
        (name !== "ApiResponse" || attributes.Status !== "OK"))
    ) {
      reject();
    }
    if (
      path.length === 2 &&
      name === "CommandResponse" &&
      attributes.Type?.toLowerCase() !== command.toLowerCase()
    ) {
      reject();
    }
    if (path.length > 2 && path[1] === "CommandResponse") {
      nodes.push({ path: path.slice(2).join("/"), attrs: attributes });
    }
  });
  parser.on("closetag", () => {
    path.pop();
  });
  parser.write(xml).close();
  return nodes;
}

export async function order(
  org: string,
  owner: string,
  input: z.infer<typeof orderInput>
) {
  const reply = (code: string, status = 200, extra: object = {}) =>
    Response.json(
      { code, ...extra },
      { status, headers: { "Cache-Control": "no-store" } }
    );
  const item = input.action === "PRICE" ? input.product : input.offer;
  const { operation, domain, site, years } = item;
  if (years !== 1 && (operation !== "REGISTER" || !domain.endsWith(".com"))) {
    return reply("UNSUPPORTED_TERM", 409);
  }
  if (!(await loadSite(org, site))) {
    return reply("SITE_NOT_FOUND", 404);
  }
  const register = operation === "REGISTER";
  if (
    input.action === "CONFIRM_ORDER" &&
    (input.confirmDomain !== domain ||
      input.offer.owner !== owner ||
      input.offer.expires < Date.now() ||
      register !== !!input.contact)
  ) {
    return reply("REVIEW_OFFER", 409);
  }
  const runDb = integrationDbPhases({ organizationId: org, userId: owner });
  const stored = await runDb(() =>
    getIntegrationTokens(org, "namecheap", owner)
  );
  if (!stored?.accessToken) {
    return reply("CONNECT_NAMECHEAP", 409);
  }
  let claimed = false;
  try {
    const { user, key } = namecheapFields(stored.accessToken);
    async function post(body: string) {
      const r = await guardedFetch(
        listRequest.url(),
        {
          method: "POST",
          headers: {
            "Content-Type": listRequest.contentType,
            Accept: "application/xml",
          },
          body,
          cache: "no-store",
          signal: AbortSignal.timeout(20_000),
        },
        { maxHops: 0 }
      );
      if (!r.ok) {
        throw new Error("Registrar unavailable");
      }
      return r.text();
    }
    async function call(command: string, params: Record<string, string>) {
      return registrarNodes(
        await post(
          new URLSearchParams({
            ApiUser: user,
            UserName: user,
            ApiKey: key,
            ClientIp: clientIp(),
            Command: command,
            ...params,
          }).toString()
        ),
        command
      );
    }
    const check = await call("namecheap.domains.check", { DomainList: domain });
    const hit = check.find((n) => n.path === "DomainCheckResult")?.attrs;
    if (
      !hit ||
      hit.Domain?.toLowerCase() !== domain ||
      hit.Available !== String(register) ||
      hit.IsPremiumName !== "false" ||
      hit.ErrorNo !== "0" ||
      Number(hit.EapFee ?? 0) !== 0
    ) {
      return reply("INELIGIBLE", 409);
    }
    const icannFee = hit.IcannFee ?? "0";
    if (!/^\d+(\.\d{1,4})?$/.test(icannFee)) {
      return reply("PRICE_UNCONFIRMED", 409);
    }
    let term = "initial";
    if (!register) {
      const list = domainRows(await post(listRequest.body({ user, key })));
      const owned = list.domains.find((d) => d.name === domain);
      if (!owned || owned.expired !== false || owned.autoRenew !== false) {
        return reply("CHECK_RENEWAL", 409);
      }
      term = owned.expires;
    }
    const tld = domain.split(".")[1];
    const rows = await call("namecheap.users.getPricing", {
      ProductType: "DOMAIN",
      ProductCategory: "DOMAINS",
      ActionName: operation,
      ProductName: tld.toUpperCase(),
    });
    const root = "UserGetPricingResult/ProductType";
    const one = (path: string) => rows.filter((n) => n.path === root + path);
    const prices = one("/ProductCategory/Product/Price").filter(
      (n) =>
        n.attrs.Duration === String(years) &&
        n.attrs.DurationType === "YEAR" &&
        n.attrs.Currency === "USD"
    );
    const price = prices[0]?.attrs.Price;
    if (
      one("").length !== 1 ||
      one("")[0].attrs.Name !== "DOMAIN" ||
      one("/ProductCategory").length !== 1 ||
      one("/ProductCategory")[0].attrs.Name !== operation ||
      one("/ProductCategory/Product").length !== 1 ||
      one("/ProductCategory/Product")[0].attrs.Name?.toLowerCase() !== tld ||
      prices.length !== 1 ||
      !price ||
      !/^\d{1,6}(\.\d{1,4})?$/.test(price) ||
      Number(price) <= 0
    ) {
      return reply("PRICE_UNCONFIRMED", 409);
    }
    if (input.action === "PRICE") {
      const quote = {
        ...item,
        price,
        icannFee,
        term,
        owner,
        account: user,
        id: crypto.randomUUID(),
        expires: Date.now() + 300_000,
      };
      if (!(await storeOffer(org, site, quote))) {
        return reply("OFFER_NOT_SAVED", 409);
      }
      return reply("QUOTED", 200, { offer: quote });
    }
    const quote = input.offer;
    if (
      price !== quote.price ||
      icannFee !== quote.icannFee ||
      term !== quote.term ||
      user !== quote.account ||
      Date.now() >= quote.expires
    ) {
      return reply("REVIEW_OFFER", 409);
    }
    const params: Record<string, string> = {
      DomainName: domain,
      Years: String(years),
      IsPremiumDomain: "false",
    };
    if (register && input.contact) {
      if (domain.endsWith(".com")) {
        params.AddFreeWhoisguard = "yes";
        params.WGEnabled = "yes";
      }
      for (const role of ["Registrant", "Tech", "Admin", "AuxBilling"]) {
        for (const [field, value] of Object.entries(input.contact)) {
          params[role + field] = value;
        }
      }
    }
    const operationKey = [domain, operation, term].join(":");
    if (!(await claimOffer(org, site, operationKey, quote))) {
      return reply("DUPLICATE_OR_STALE", 409);
    }
    claimed = true;
    const response = await call(
      register ? "namecheap.domains.create" : "namecheap.domains.renew",
      params
    );
    const row = response.find(
      (n) => n.path === (register ? "DomainCreateResult" : "DomainRenewResult")
    )?.attrs;
    if (
      !row ||
      row[register ? "Domain" : "DomainName"]?.toLowerCase() !== domain ||
      row[register ? "Registered" : "Renew"] !== "true" ||
      row.NonRealTimeDomain === "true" ||
      !/^\d+$/.test(row.OrderID ?? "") ||
      !/^\d+(\.\d+)?$/.test(row.ChargedAmount ?? "")
    ) {
      return reply("RECONCILE", 502);
    }
    const result = {
      domain,
      status: "confirmed",
      orderId: row.OrderID,
      charged: row.ChargedAmount,
    };
    if (!(await receipt(org, site, operationKey, result))) {
      return reply("RECONCILE", 502);
    }
    let privacy: boolean | null = null;
    let autoRenew: boolean | null = null;
    if (register) {
      try {
        const owned = domainRows(
          await post(listRequest.body({ user, key }))
        ).domains.find((d) => d.name === domain);
        autoRenew = owned?.autoRenew ?? null;
        privacy = owned?.privacy ?? null;
      } catch {
        // A failed read after the receipt must never trigger a second charge.
      }
    }
    return reply("CONFIRMED", 200, { result, autoRenew, privacy });
  } catch {
    return reply(claimed ? "RECONCILE" : "REGISTRAR_UNCONFIRMED", 502);
  }
}
