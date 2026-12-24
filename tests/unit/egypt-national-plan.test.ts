import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function readRegistry(file: string) {
  return JSON.parse(readFileSync(`docs/registry/${file}`, "utf8"));
}

const registry = readRegistry("acceptance.json");
const catalog = readRegistry("EGYPT_INTEGRATIONS_REGISTRY.json");
const officialSiteHosts = new Set([
  "digital.gov.eg",
  "www.capmas.gov.eg",
  "psm.gov.eg",
  "www.nuca-services.gov.eg",
  "www.shakwa.eg",
  "www.labour.gov.eg",
  "mcit.gov.eg",
  "itida.gov.eg",
]);

describe("Egypt national phase 0", () => {
  it("links all national sections and the continuation order to the existing acceptance registry", () => {
    const { nationalPlan, requirements } = registry;
    const byId = new Map(
      requirements.map((requirement: { id: string; orders: string[] }) => [
        requirement.id,
        requirement.orders,
      ])
    );
    expect(
      nationalPlan.sections.map((entry: { section: number }) => entry.section)
    ).toEqual(Array.from({ length: 34 }, (_, index) => index + 1));
    for (const section of nationalPlan.sections) {
      expect(section.requirementIds.length).toBeGreaterThan(0);
      for (const id of section.requirementIds) {
        expect(byId.get(id)).toContain(nationalPlan.orderId);
      }
    }
    expect(byId.get("ADD-REGISTRY-RESUME")).toContain("ORD-036");
    expect(byId.get("VIS-GOV-INTEGRATIONS")).toEqual([
      "ORD-036",
      nationalPlan.orderId,
    ]);
    expect(byId.get("EGY-CLOUD-LAB")).toContain("ORD-038");
    expect(
      new Set(registry.orders.map((order: { id: string }) => order.id)).size
    ).toBe(registry.orders.length);
    expect(byId.size).toBe(requirements.length);
  });

  it("publishes only documented public sources in the initial catalogue", () => {
    const ids = catalog.records.map((entry: { id: string }) => entry.id);
    expect(ids).toHaveLength(8);
    expect(new Set(ids).size).toBe(ids.length);
    expect(catalog.transactionEnabled).toBe(false);
    expect(catalog.verifiedAuthorizedApis).toEqual([]);
    for (const entry of catalog.records) {
      const officialUrl = new URL(entry.url);
      expect(officialUrl.protocol).toBe("https:");
      expect(officialSiteHosts.has(officialUrl.hostname)).toBe(true);
      expect(["public-information", "official-referral"]).toContain(
        entry.access
      );
      expect(entry.evidence.length).toBeGreaterThan(0);
      for (const source of entry.evidence) {
        expect(new URL(source).protocol).toBe("https:");
      }
      for (const area of entry.areas) {
        expect(catalog.serviceAreas).toContain(area);
      }
      if (entry.publicCheck === "accessible-http") {
        expect(entry.observedHttpStatus).toBe(200);
      }
    }
  });

  it("distinguishes expired funding from eligibility research", () => {
    const row = catalog.records.find(
      ({ id }: { id: string }) => id === "itida-support"
    );
    expect(row.opportunities).toEqual([
      expect.objectContaining({
        status: "deadline-passed",
        deadline: "2026-10-29",
      }),
      expect.objectContaining({ status: "eligibility-review" }),
    ]);
    expect(row.opportunities[0].deadline < catalog.asOf).toBe(true);
  });
});

describe("offline public referral pilot", () => {
  it.each([
    [
      "عايز أجدّد رخصة محل في القاهرة",
      "public-local-services",
      "https://psm.gov.eg/services/search",
    ],
    [
      "إزاي أعمل توكيل عام في القضايا",
      "digital-egypt",
      "https://digital.gov.eg/",
    ],
    [
      "عايز أقدم شكوى حكومية",
      "government-complaints",
      "https://www.shakwa.eg/",
    ],
    [
      "عايز أشوف فرص عمل",
      "labour-jobs",
      "https://www.labour.gov.eg/ar/%D9%81%D8%B1%D8%B5-%D8%A7%D9%84%D8%B9%D9%85%D9%84/",
    ],
  ])("resolves %s to an official referral", (query, id, url) => {
    const result = JSON.parse(
      execFileSync(
        process.execPath,
        ["scripts/egypt/public-referral.mjs", query],
        {
          encoding: "utf8",
        }
      )
    );
    expect(result).toMatchObject({
      outcome: "official-referral",
      transactionEnabled: false,
      checkedAt: catalog.asOf,
      id,
      url,
    });
  });

  it("leaves an unsupported request unverified without returning the input", () => {
    const input = "استعلام غير مدعوم - 12345678900000";
    const output = execFileSync(
      process.execPath,
      ["scripts/egypt/public-referral.mjs", input],
      {
        encoding: "utf8",
      }
    );
    expect(JSON.parse(output)).toMatchObject({
      outcome: "unverified",
      transactionEnabled: false,
    });
    expect(output).not.toContain("12345678900000");
  });
});
