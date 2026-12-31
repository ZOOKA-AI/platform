import "server-only";

import { compare } from "bcrypt-ts";
import { eq } from "drizzle-orm";
import {
  type AccountIdentity,
  accountAuthV1Enabled,
  readActorCredential,
  readLoginCredential,
} from "@/lib/db/account-auth-v1";
import { accountDatabaseError } from "@/lib/db/diagnostics";
import { adminDb } from "@/lib/db/queries";
import { user } from "@/lib/db/schema";
import {
  decryptWorkspaceSecret,
  encryptWorkspaceSecret,
} from "@/lib/workspace/secrets/crypto";
import { DUMMY_PASSWORD } from "./dummy-password";

export async function verifyLoginPassword(
  email: string,
  password: string
): Promise<AccountIdentity | null> {
  let row: (AccountIdentity & { password: string | null }) | null;
  try {
    if (accountAuthV1Enabled()) {
      row = await readLoginCredential(email);
    } else {
      const [legacy] = await adminDb()
        .select({ id: user.id, email: user.email, password: user.password })
        .from(user)
        .where(eq(user.email, email))
        .limit(1);
      row = legacy ?? null;
    }
  } catch (error) {
    throw accountDatabaseError("lookup", error);
  }
  const match = await compare(password, row?.password ?? DUMMY_PASSWORD);
  return match && row?.password ? { id: row.id, email: row.email } : null;
}

export async function verifyFactorPassword(id: string, password: string) {
  let verifier: string | null;
  if (accountAuthV1Enabled()) {
    verifier = await readActorCredential(id);
  } else {
    const [row] = await adminDb()
      .select({ password: user.password })
      .from(user)
      .where(eq(user.id, id))
      .limit(1);
    verifier = row?.password ?? null;
  }
  const match = await compare(password, verifier ?? DUMMY_PASSWORD);
  if (!verifier || !match) {
    return null;
  }
  // Preserve the existing AAD so pending setup is invalidated by a password change.
  const purpose = `factor-setup:${verifier}`;
  return {
    encryptSetup: (ticket: string) =>
      encryptWorkspaceSecret(ticket, id, purpose),
    decryptSetup: (proof: string) => decryptWorkspaceSecret(proof, id, purpose),
  };
}
