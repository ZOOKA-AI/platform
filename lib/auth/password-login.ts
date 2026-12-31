import "server-only";

import { compare } from "bcrypt-ts";
import { verifyLoginPassword } from "./account-credentials";
import { DUMMY_PASSWORD } from "./dummy-password";
import { checkPasswordFactor } from "./password-factor";
import { loginAttemptAllowed, loginSucceeded } from "./throttle";

export async function authorizePasswordAccount(
  credentials: { email?: unknown; password?: unknown; factorCode?: unknown },
  request?: Request
) {
  const email = String(credentials.email ?? "")
    .trim()
    .toLowerCase();
  const password = String(credentials.password ?? "");
  const forwarded = request?.headers?.get?.("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() ?? "";
  if (!loginAttemptAllowed(email, ip)) {
    await compare(password, DUMMY_PASSWORD);
    return null;
  }

  const identity = await verifyLoginPassword(email, password);
  const factorCode = String(credentials.factorCode ?? "").trim();
  if (!identity || !(await checkPasswordFactor(identity.id, factorCode))) {
    return null;
  }
  loginSucceeded(email);
  return { ...identity, type: "regular" as const };
}
