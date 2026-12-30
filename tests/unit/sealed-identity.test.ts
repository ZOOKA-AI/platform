import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The licensed identity ships sealed (#25). The repository holds ciphertext only; the build
 * unseals it with BRAND_SEAL_KEY and fails without the key instead of publishing a guess.
 */

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("sealed licensed identity", () => {
  it("keeps the identity source free of plaintext names and addresses", () => {
    const source = read("lib/legal-entity.ts");
    expect(source).not.toMatch(
      /Royal Haroon|رويال هارون|Compass Building|كومباس|\+971\d{6,}/
    );
    expect(source).toContain('from "./brand-identity.generated"');
  });

  it("stores only an AES-256-GCM envelope", () => {
    const sealed = JSON.parse(read("lib/brand-sealed.json"));
    expect(Object.keys(sealed).sort()).toEqual([
      "alg",
      "data",
      "iv",
      "tag",
      "v",
    ]);
    expect(sealed.alg).toBe("aes-256-gcm");
  });

  it("never commits the unsealed module", () => {
    expect(read(".gitignore")).toContain("lib/brand-identity.generated.ts");
  });

  it("unseals before the build and before CI typechecks", () => {
    expect(JSON.parse(read("package.json")).scripts.prebuild).toMatch(
      /^node scripts\/unseal-identity\.mjs && /
    );
    const gate = read(".github/workflows/gate.yml");
    const unseal = gate.indexOf("node scripts/unseal-identity.mjs");
    expect(unseal).toBeGreaterThan(-1);
    expect(unseal).toBeLessThan(gate.indexOf("pnpm exec tsc --noEmit"));
  });
});
