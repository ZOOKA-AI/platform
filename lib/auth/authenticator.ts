import { createHmac, timingSafeEqual } from "node:crypto";

export function base32(bytes: Buffer) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let pending = 0;
  let bits = 0;
  let result = "";
  for (const byte of bytes) {
    pending = (pending << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += alphabet[(pending >>> bits) & 31];
    }
  }
  if (bits) {
    result += alphabet[(pending << (5 - bits)) & 31];
  }
  return result;
}

// RFC 6238, SHA-1, 30 seconds, six digits. No future or stale window.
export function validStep(
  seed: Buffer,
  code: string,
  now: number
): number | null {
  if (!/^[0-9]{6}$/.test(code)) {
    return null;
  }
  const step = Math.floor(now / 30_000);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", seed).update(counter).digest();
  const binary = mac.readUInt32BE(mac[19] & 15) & 0x7f_ff_ff_ff;
  const expected = String(binary % 1_000_000).padStart(6, "0");
  return timingSafeEqual(Buffer.from(code), Buffer.from(expected))
    ? step
    : null;
}
