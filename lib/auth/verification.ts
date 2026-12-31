import { and, eq, gt, isNull } from "drizzle-orm";
import {
  hashToken,
  isTokenShape,
  newToken,
  TOKEN_TTL,
} from "@/lib/auth/registration";
import {
  accountAuthV1Enabled,
  accountEmailIsVerified,
  consumeAccountVerification,
  issueAccountToken,
  lookupAccountVerification,
} from "@/lib/db/account-auth-v1";
import {
  emailVerificationToken,
  passwordResetToken,
  user,
} from "@/lib/db/schema";

/**
 * Email-verification tokens: issued once, stored only as a digest, single use,
 * and consumed by one conditional UPDATE so two concurrent clicks cannot both
 * succeed.
 *
 * The database handle is injected (defaulting to the app's) so the real SQL can
 * be exercised against a real PostgreSQL engine in tests instead of a mock.
 */

/**
 * A database handle. Kept deliberately loose: the app passes its node-postgres
 * Drizzle client, tests pass a PGlite one, and both are structurally different
 * at the type level while running the same SQL.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

/**
 * Resolves the bootstrap handle lazily so importing this module never opens a
 * connection. The token tables (0052) are bootstrap-only: they are read before a
 * session exists, so this must never be the tenant runtime role. Async because a
 * static `require` of a path alias does not resolve under the test runner.
 */
async function defaultDb(): Promise<AnyDb> {
  const queries = await import("@/lib/db/queries");
  return queries.adminDb() as AnyDb;
}

export interface IssueResult {
  token: string;
  hash: string;
  expiresAt: Date;
}

export async function issueVerificationToken(
  userId: string,
  options: { db?: AnyDb; now?: number } = {}
): Promise<IssueResult> {
  const { token, hash } = newToken();
  if (!options.db && accountAuthV1Enabled()) {
    const expiresAt = await issueAccountToken("verification", userId, hash);
    return { token, hash, expiresAt };
  }
  const expiresAt = new Date(
    (options.now ?? Date.now()) + TOKEN_TTL.verificationMs
  );

  const db = options.db ?? (await defaultDb());
  await db
    .insert(emailVerificationToken)
    .values({ tokenHash: hash, userId, expiresAt });
  return { token, hash, expiresAt };
}

export type ConsumeResult =
  | { ok: true; userId: string; emailMarked?: true }
  | { ok: false; reason: "bad_shape" | "unknown_or_used" };

export async function consumeVerificationToken(
  rawToken: string,
  options: { db?: AnyDb; now?: number } = {}
): Promise<ConsumeResult> {
  if (!isTokenShape(rawToken)) {
    return { ok: false, reason: "bad_shape" };
  }
  if (!options.db && accountAuthV1Enabled()) {
    const userId = await consumeAccountVerification(hashToken(rawToken));
    return userId
      ? { ok: true, userId, emailMarked: true }
      : { ok: false, reason: "unknown_or_used" };
  }
  const db = options.db ?? (await defaultDb());
  const at = new Date(options.now ?? Date.now());

  const rows = await db
    .update(emailVerificationToken)
    .set({ usedAt: at })
    .where(
      and(
        eq(emailVerificationToken.tokenHash, hashToken(rawToken)),
        isNull(emailVerificationToken.usedAt),
        gt(emailVerificationToken.expiresAt, at)
      )
    )
    .returning({ userId: emailVerificationToken.userId });

  const row = (rows as Array<{ userId: string }>)[0];
  return row
    ? { ok: true, userId: row.userId }
    : { ok: false, reason: "unknown_or_used" };
}

/**
 * Reads a token row without consuming it.
 *
 * Needed because a GET on a verification link is not always the account holder:
 * mail scanners and a page refresh both spend the single-use token, and the
 * person who clicks afterwards must not be told their link is invalid.
 */
export interface VerificationTokenRecord {
  userId: string;
  usedAt: Date | null;
  expiresAt: Date;
}

export async function findVerificationToken(
  rawToken: string,
  options: { db?: AnyDb } = {}
): Promise<VerificationTokenRecord | null> {
  if (!isTokenShape(rawToken)) {
    return null;
  }
  if (!options.db && accountAuthV1Enabled()) {
    return lookupAccountVerification(hashToken(rawToken));
  }
  const db = options.db ?? (await defaultDb());
  const rows = await db
    .select({
      userId: emailVerificationToken.userId,
      usedAt: emailVerificationToken.usedAt,
      expiresAt: emailVerificationToken.expiresAt,
    })
    .from(emailVerificationToken)
    .where(eq(emailVerificationToken.tokenHash, hashToken(rawToken)))
    .limit(1);
  return ((rows as VerificationTokenRecord[])[0] ??
    null) as VerificationTokenRecord | null;
}

/** Whether the address on this account has already been confirmed. */
export async function isEmailVerified(
  userId: string,
  options: { db?: AnyDb } = {}
): Promise<boolean> {
  if (!options.db && accountAuthV1Enabled()) {
    return accountEmailIsVerified(userId);
  }
  const db = options.db ?? (await defaultDb());
  const rows = await db
    .select({ emailVerifiedAt: user.emailVerifiedAt })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  const row = (rows as Array<{ emailVerifiedAt: Date | null }>)[0];
  return Boolean(row?.emailVerifiedAt);
}

export async function markEmailVerified(
  userId: string,
  options: { db?: AnyDb; now?: number } = {}
) {
  if (!options.db && accountAuthV1Enabled()) {
    throw new Error("account_verification_token_required");
  }
  const db = options.db ?? (await defaultDb());
  await db
    .update(user)
    .set({ emailVerifiedAt: new Date(options.now ?? Date.now()) })
    .where(eq(user.id, userId));
}

/**
 * The same single-use claim, for password reset tokens.
 *
 * It lives here so the reset path in lib/db/queries.ts runs exactly the SQL
 * these tests exercise, instead of a copy of it.
 */
export async function claimPasswordResetToken(
  tokenHash: string,
  options: { db?: AnyDb; now?: number } = {}
): Promise<string | null> {
  const db = options.db ?? (await defaultDb());
  const at = new Date(options.now ?? Date.now());

  const rows = await db
    .update(passwordResetToken)
    .set({ usedAt: at })
    .where(
      and(
        eq(passwordResetToken.tokenHash, tokenHash),
        isNull(passwordResetToken.usedAt),
        gt(passwordResetToken.expiresAt, at)
      )
    )
    .returning({ userId: passwordResetToken.userId });

  const row = (rows as Array<{ userId: string }>)[0];
  return row?.userId ?? null;
}
