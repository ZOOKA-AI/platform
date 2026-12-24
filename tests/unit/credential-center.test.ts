import { describe, expect, test } from "vitest";
import { readCredentialRegistry } from "@/lib/admin/credentials";

const generated_at = "2026-12-03T00:00:00Z";
const entry = {
  id: "example",
  service: "Example",
  storage: "vault",
  scopes: ["read:data"],
  expiry: "2027-01-01",
  last_verified: generated_at,
  status: "live",
};
const read = (...entries: unknown[]) =>
  readCredentialRegistry(JSON.stringify({ generated_at, entries }));

describe("credential status snapshot", () => {
  test("accepts dated metadata with scopes and expiry", () => {
    expect(read(entry)).toEqual({ generated_at, entries: [entry] });
  });

  test("rejects missing, invalid, empty or duplicate data", () => {
    expect(readCredentialRegistry("")).toBeNull();
    expect(readCredentialRegistry("{")).toBeNull();
    expect(read()).toBeNull();
    expect(read(entry, entry)).toBeNull();
  });

  test("rejects extra fields, raw locations and token-like strings", () => {
    expect(read({ ...entry, token: "example" })).toBeNull();
    expect(read({ ...entry, storage: "vault/raw-account-path" })).toBeNull();
    expect(
      read({ ...entry, scopes: ["unexpected sk_live_sample88"] })
    ).toBeNull();
    expect(read({ ...entry, service: "ghp_exampletest" })).toBeNull();
  });
});
