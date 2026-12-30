import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  CONTACT_EMAIL,
  fillLegalTokens,
  LEGAL_ADDRESS,
  LEGAL_ENTITY_NAME,
} from "@/lib/legal-entity";

const root = process.cwd();
const syntheticIdentity = process.env.ZOOKA_LOCAL_TEST_IDENTITY === "1";

describe("legal pages name the operator", () => {
  for (const page of ["app/terms/page.tsx", "app/privacy/page.tsx"]) {
    it(`${page} renders the legal entity, address and contact`, () => {
      const src = readFileSync(join(root, page), "utf8");
      expect(src).toContain("@/lib/legal-entity");
      expect(src).toContain("LEGAL_ENTITY_NAME");
      expect(src).toContain("LEGAL_ADDRESS");
      expect(src).toContain("CONTACT_EMAIL");
      expect(src).not.toMatch(/\[[A-Z_]{3,}\]/);
    });
  }

  it.skipIf(syntheticIdentity)(
    "the licensed operator and monitored inbox are configured",
    () => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      expect(LEGAL_ENTITY_NAME.en).toMatch(/Royal Haroon/i);
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      expect(LEGAL_ADDRESS.en).toMatch(/Ras Al Khaimah/i);
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      expect(CONTACT_EMAIL).toMatch(/@zooka-ai\.com$/);
    }
  );

  it.skipIf(!syntheticIdentity)(
    "uses only synthetic operator data during a local test",
    () => {
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      expect(LEGAL_ENTITY_NAME.en).toBe("Synthetic unit-test operator");
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      expect(LEGAL_ADDRESS.en).toBe("Synthetic unit-test address");
      // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
      expect(CONTACT_EMAIL).toMatch(/@zooka-ai\.com$/);
    }
  );

  it("fillLegalTokens leaves no raw token behind", () => {
    const out = fillLegalTokens(
      "[LEGAL_ENTITY_NAME] — [LEGAL_ADDRESS] — [CONTACT_EMAIL]",
      "ar"
    );
    expect(out).not.toContain("[LEGAL_");
    expect(out).toContain(LEGAL_ENTITY_NAME.ar);
  });
});
