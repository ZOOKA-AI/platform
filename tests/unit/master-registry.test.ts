import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

interface Requirement {
  id: string;
  source: string;
  requirement: string;
  owner: string;
  status: string;
  acceptance: string;
  orders: string[];
  evidence: string[];
  blocker?: string;
}

interface Registry {
  statuses: string[];
  constraints: string[];
  orders: { id: string; source: string }[];
  requirements: Requirement[];
  registry_issue: string;
  production: { url: string; sha: string; deployment: string };
  checkpoints: {
    id: string;
    owner: string;
    status: string;
    detail: string;
    next: string;
    sha?: string;
    requirementIds: string[];
    evidence: string[];
  }[];
  historicalCrosswalk: {
    id: string;
    orders: string[];
    requirementIds: string[];
    originalTitle: string;
    originalAcceptance: string;
    sourceEvidence: string[];
  }[];
}

const registry = JSON.parse(
  readFileSync("docs/registry/acceptance.json", "utf8")
) as Registry;
const requirements = registry.requirements;
const knownRequirements = new Set(requirements.map((row) => row.id));
const knownOrders = new Set(registry.orders.map((order) => order.id));

describe("unified master registry", () => {
  test("keeps unique stable IDs and coverage for every order", () => {
    expect(knownOrders.size).toBe(registry.orders.length);
    const rows = [...requirements, ...registry.checkpoints];
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    expect(new Set(requirements.flatMap((row) => row.orders))).toEqual(
      knownOrders
    );
    for (const order of registry.orders) {
      expect(order.id).toMatch(/^ORD-\d{3}$/);
      expect(order.source.trim()).not.toBe("");
    }
    for (const row of rows) {
      expect(row.id).toMatch(/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/);
      expect(registry.statuses).toContain(row.status);
      expect(row.owner.trim()).not.toBe("");
      if (row.status === "TESTED" || row.status === "VERIFIED_PRODUCTION") {
        expect(row.evidence.length, row.id).toBeGreaterThan(0);
      }
    }
  });

  test("keeps concrete acceptance, blockers, all layers and both skill packs", () => {
    const layers = new Set(
      requirements.flatMap((row) => row.source.match(/layer_\d\d/g) ?? [])
    );
    expect([...layers].sort()).toEqual(
      Array.from(
        { length: 13 },
        (_, index) => `layer_${String(index + 1).padStart(2, "0")}`
      )
    );
    const sources = requirements.map((row) => row.source);
    expect(sources).toContain("ZOOKA_GLOBAL_MASTER_SKILLS@1.0.0");
    expect(sources).toContain(
      "ZOOKA_ADVANCED_INTELLIGENCE_AND_CYBER_SHIELD@2.0.0"
    );
    for (const row of requirements) {
      expect(row.requirement.trim(), row.id).not.toBe("");
      expect(row.source.trim(), row.id).not.toBe("");
      expect(row.acceptance.trim(), row.id).not.toBe("");
      expect(row.orders.length, row.id).toBeGreaterThan(0);
      if (row.status === "BLOCKED") {
        expect(row.blocker, row.id).toBeTruthy();
      }
    }
  });

  test("resolves historical order and requirement aliases with their original acceptance", () => {
    expect(registry.historicalCrosswalk.length).toBeGreaterThanOrEqual(43);
    const historicalProof = registry.historicalCrosswalk.flatMap(
      (row) => row.sourceEvidence
    );
    expect(historicalProof).toContain(
      "https://github.com/ZOOKA-AI/platform/pull/372"
    );
    expect(historicalProof).toContain(
      "https://github.com/ZOOKA-AI/platform/pull/483"
    );
    for (const row of registry.historicalCrosswalk) {
      expect(row.orders.length, row.id).toBeGreaterThan(0);
      expect(row.requirementIds.length, row.id).toBeGreaterThan(0);
      expect(row.originalTitle.trim(), row.id).not.toBe("");
      expect(row.originalAcceptance.trim(), row.id).not.toBe("");
      for (const order of row.orders) {
        expect(knownOrders.has(order), row.id).toBe(true);
      }
      for (const id of row.requirementIds) {
        expect(knownRequirements.has(id), row.id).toBe(true);
      }
    }
  });

  test("links checkpoints, uses exact production identity and keeps the owner's constraints", () => {
    expect(registry.registry_issue).toBe(
      "https://github.com/ZOOKA-AI/platform/issues/344"
    );
    expect(registry.production.url).toBe("https://zooka-ai.com");
    expect(registry.production.sha).toMatch(/^[a-f0-9]{40}$/);
    expect(registry.production.deployment).toMatch(/^dpl_[A-Za-z0-9]+$/);
    for (const row of registry.checkpoints) {
      expect(row.detail.trim(), row.id).not.toBe("");
      expect(row.next.trim(), row.id).not.toBe("");
      expect(row.requirementIds.length, row.id).toBeGreaterThan(0);
      for (const id of row.requirementIds) {
        expect(knownRequirements.has(id), row.id).toBe(true);
      }
      if (row.sha !== undefined) {
        expect(row.sha).toMatch(/^[a-f0-9]{40}$/);
      }
    }
    expect(registry.constraints.join(" ")).toContain("50 USD per month");
    expect(JSON.stringify(registry)).not.toMatch(
      /shpat_|xox[bp]-|sk_live|ghp_|eyJhbGci|-----BEGIN|claude\.ai\/code\/session_/
    );
  });
});
