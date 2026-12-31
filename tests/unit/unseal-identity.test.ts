import { spawnSync } from "node:child_process";
import { createCipheriv, randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const fixture = {
  legalNameEn: "Synthetic QA Operator",
  address: "Synthetic address",
  legalNameAr: "مشغّل تجريبي",
};
let directory: string;
let key: Buffer;
let output: string;

function seal(identity: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(identity), "utf8"),
    cipher.final(),
  ]);
  return {
    v: 1,
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: ciphertext.toString("base64"),
  };
}

function writeEnvelope(envelope: ReturnType<typeof seal>) {
  writeFileSync(
    join(directory, "lib", "brand-sealed.json"),
    JSON.stringify(envelope)
  );
}

function run(keyOverride?: string) {
  const env = { ...process.env };
  env.BRAND_SEAL_KEY = undefined;
  if (keyOverride !== undefined) {
    env.BRAND_SEAL_KEY = keyOverride;
  }
  return spawnSync(
    process.execPath,
    [join(directory, "scripts", "unseal-identity.mjs")],
    {
      cwd: tmpdir(),
      env,
      encoding: "utf8",
      windowsHide: true,
    }
  );
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "zooka identity test "));
  key = randomBytes(32);
  output = join(directory, "lib", "brand-identity.generated.ts");
  mkdirSync(join(directory, "lib"));
  mkdirSync(join(directory, "scripts"));
  copyFileSync(
    "scripts/unseal-identity.mjs",
    join(directory, "scripts", "unseal-identity.mjs")
  );
  writeEnvelope(seal(fixture));
});

afterEach(() => {
  key.fill(0);
  rmSync(directory, { recursive: true, force: true });
});

describe("generates the sealed identity module", () => {
  it("uses a quoted dotenv value and writes only the legal fields", () => {
    writeEnvelope(seal({ ...fixture, unrelated: "test-only unrelated field" }));
    writeFileSync(
      join(directory, ".env.local"),
      `# test\r\nBRAND_SEAL_KEY = "${key.toString("base64")}"\r\n`
    );
    const result = run();
    expect(result.status).toBe(0);
    const generated = readFileSync(output, "utf8");
    expect(generated).toContain(fixture.legalNameAr);
    expect(generated).toContain(fixture.address);
    expect(generated).not.toContain("unrelated");
    expect(result.stdout).not.toContain(fixture.legalNameEn);
    expect(run(key.toString("base64")).status).toBe(0);
    expect(readFileSync(output, "utf8")).toBe(generated);
  });

  it("rejects missing and malformed keys before creating output", () => {
    for (const value of [undefined, `${key.toString("base64")}!`]) {
      expect(run(value).status).toBe(1);
      expect(existsSync(output)).toBe(false);
    }
  });

  it("rejects an invalid envelope version and an invalid tag without leaking contents", () => {
    const valid = seal(fixture);
    for (const envelope of [
      { ...valid, v: 9 },
      { ...valid, tag: randomBytes(16).toString("base64") },
    ]) {
      writeEnvelope(envelope);
      const rejected = run(key.toString("base64"));
      expect(rejected.status).toBe(1);
      expect(rejected.stderr).toMatch(/verify and decode/);
      expect(rejected.stderr).not.toContain(fixture.legalNameEn);
      expect(existsSync(output)).toBe(false);
    }
  });

  it("rejects an incomplete legal payload after successful authentication", () => {
    writeEnvelope(seal({ ...fixture, address: " " }));
    const result = run(key.toString("base64"));
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/missing a name or address/);
    expect(existsSync(output)).toBe(false);
  });
});
