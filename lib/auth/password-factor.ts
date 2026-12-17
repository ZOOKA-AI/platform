import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { compare } from "bcrypt-ts";
import { sql } from "drizzle-orm";
import { adminDb } from "@/lib/db/queries";
import {
  decryptWorkspaceSecret,
  encryptWorkspaceSecret,
} from "@/lib/workspace/secrets/crypto";
import { base32, validStep } from "./authenticator";
import { createThrottle } from "./throttle";

const throttle = createThrottle({ limit: 8, windowMs: 900_000 });
// Only for random 128-bit recovery codes. Setup uses the existing bcrypt verifier as AES-GCM associated data, never a fast password digest.
const recoveryDigest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export async function factorState(id: string) {
  // A missing migration and a database error are distinct. Errors must propagate.
  const [schema] = await adminDb().execute<{
    installed: boolean;
    filtered: boolean | null;
  }>(sql`
    SELECT to_regclass('public.account_password_factor') IS NOT NULL AS installed,
      row_security_active(to_regclass('public.account_password_factor')) AS filtered
  `);
  if (schema.installed === false) {
    return "unavailable";
  }
  if (schema.filtered !== false) {
    throw new Error("factor_store_unavailable");
  }
  const rows = await adminDb().execute(sql`
    SELECT user_id FROM public.account_password_factor WHERE user_id = ${id}
  `);
  return rows.length ? "enabled" : "disabled";
}

export async function checkPasswordFactor(
  id: string,
  code: string,
  disable = false
) {
  if ((await factorState(id)) !== "enabled") {
    return !disable;
  }
  if (!throttle.check(`verify:${id}`).allowed) {
    return false;
  }
  const db = adminDb();
  if (/^[a-f0-9]{32}$/.test(code)) {
    const removed = await db.execute(sql`
      DELETE FROM public.account_password_factor
      WHERE user_id = ${id} AND recovery_hash = ${recoveryDigest(code)} RETURNING user_id
    `);
    return removed.length === 1;
  }
  if (!/^[0-9]{6}$/.test(code)) {
    return false;
  }
  const [row] = await db.execute<{ envelope: string }>(sql`
    SELECT envelope FROM public.account_password_factor WHERE user_id = ${id}
  `);
  if (!row) {
    return false;
  }
  const seed = decryptWorkspaceSecret(row.envelope, id, "password-factor");
  const step = validStep(Buffer.from(seed, "hex"), code, Date.now());
  if (step === null) {
    return false;
  }
  const guard = sql`user_id = ${id} AND envelope = ${row.envelope} AND last_step < ${step}`;
  const result = await db.execute(
    disable
      ? sql`DELETE FROM public.account_password_factor WHERE ${guard} RETURNING user_id`
      : sql`UPDATE public.account_password_factor SET last_step = ${step} WHERE ${guard} RETURNING user_id`
  );
  return result.length === 1;
}

export async function manageFactor(
  id: string,
  op: string,
  password: string,
  code: string,
  proof: string
) {
  if (
    !throttle.check(`manage:${id}`).allowed ||
    !password ||
    password.length > 256
  ) {
    return null;
  }
  const [row] = await adminDb().execute<{ password: string | null }>(sql`
    SELECT password FROM public."User" WHERE id = ${id}
  `);
  if (!row?.password || !(await compare(password, row.password))) {
    return null;
  }
  if (op === "disable") {
    return (await checkPasswordFactor(id, code, true))
      ? { state: "disabled" as const }
      : null;
  }
  if ((await factorState(id)) !== "disabled") {
    return null;
  }
  if (op === "begin") {
    const seed = randomBytes(20);
    const recovery = randomBytes(16).toString("hex");
    const ticket = JSON.stringify({
      seed: seed.toString("hex"),
      recovery: recoveryDigest(recovery),
      expires: Date.now() + 300_000,
    });
    return {
      state: "setup" as const,
      secret: base32(seed),
      recovery,
      proof: encryptWorkspaceSecret(ticket, id, `factor-setup:${row.password}`),
    };
  }
  if (op !== "enable" || proof.length > 1024) {
    return null;
  }
  const pending = JSON.parse(
    decryptWorkspaceSecret(proof, id, `factor-setup:${row.password}`)
  );
  if (pending.expires <= Date.now()) {
    return null;
  }
  const step = validStep(Buffer.from(pending.seed, "hex"), code, Date.now());
  if (step === null) {
    return null;
  }
  const envelope = encryptWorkspaceSecret(pending.seed, id, "password-factor");
  await adminDb().execute(sql`
    INSERT INTO public.account_password_factor (user_id, envelope, recovery_hash, last_step)
    VALUES (${id}, ${envelope}, ${pending.recovery}, ${step})
  `);
  return { state: "enabled" as const };
}
