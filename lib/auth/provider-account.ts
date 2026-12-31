import "server-only";

import { randomBytes } from "node:crypto";
import { createUser, getUser } from "@/lib/db/queries";

/** Call only after the provider or the phone ticket has proved the identity. */
export async function resolveTrustedProviderAccount(email: string) {
  const [existing] = await getUser(email);
  if (existing) {
    return { identity: existing, created: false };
  }

  // A provider-created account has no user-known password until recovery.
  const created = await createUser(email, randomBytes(24).toString("hex"));
  return {
    identity: created ?? (await getUser(email))[0] ?? null,
    created: Boolean(created),
  };
}
