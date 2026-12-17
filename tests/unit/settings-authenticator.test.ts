import { expect, it } from "vitest";
import { base32, validStep } from "@/lib/auth/authenticator";

it("matches RFC 6238 SHA-1 vectors truncated to six digits", () => {
  const bytes = Buffer.from("12345678901234567890");
  expect(base32(bytes)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  expect(validStep(bytes, "287082", 59000)).toBe(1);
  expect(validStep(bytes, "287082", 60000)).toBeNull();
  expect(validStep(bytes, "081804", 1111111109000)).toBe(Math.floor(1111111109 / 30));
  expect(validStep(bytes, "81804", 1111111109000)).toBeNull();
});
