import "server-only";
import { sql } from "drizzle-orm";
import { adminDb, db } from "@/lib/db/queries";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import { CANONICAL_APP_ORIGIN, resolveEmailBase } from "@/lib/email/base";
import { renderShell, sendMail } from "@/lib/email/send";

// Once the opt-in is on, a relay outage must not silently add existing users.
export function invitationConsentRequired() {
  return process.env.WORKSPACE_INVITATION_EMAIL_ENABLED === "true";
}
export function invitationMailEnabled() {
  return (
    process.env.VERCEL_ENV === "production" &&
    invitationConsentRequired() &&
    Boolean(
      process.env.ZOOKA_MAIL_KEY?.trim() ||
        process.env.ZOOKA_MAIL_KEY_NEXT?.trim()
    ) &&
    resolveEmailBase() === CANONICAL_APP_ORIGIN
  );
}

interface Dispatch {
  organizationId: string;
  userId: string;
  invitationId: string;
  role: "admin" | "member";
  expiresAt: string;
  lang: "ar" | "en";
}

// The owner confirms a specific revision. Commit a durable claim before
// contacting the relay. A timeout is ambiguous and must never auto-retry.
export async function dispatchInvitation(input: Dispatch) {
  if (!invitationMailEnabled()) {
    return "disabled";
  }
  const { organizationId, userId, invitationId, role, expiresAt, lang } = input;
  const claim = await runInTenantPhase({ organizationId, userId }, async () => {
    const rows = (await db.execute(sql`
   SELECT i.email FROM "Invitation" i
   JOIN "OrganizationMember" m ON m."organizationId"=i."organizationId"
   WHERE i.id=${invitationId}::uuid AND i."organizationId"=${organizationId}::uuid
   AND m."userId"=${userId}::uuid AND m.role='owner'
   AND i."acceptedAt" IS NULL AND i."expiresAt">now() AND i.role=${role}
   AND i."expiresAt"=${expiresAt}::timestamp
   FOR UPDATE OF i
  `)) as unknown as { email: string }[];
    if (!rows[0]) {
      return null;
    }
    const receipt = (await db.execute(sql`
   INSERT INTO "MailAudit" ("organizationId","userId",action,"targetId",metadata)
   SELECT ${organizationId}::uuid,${userId}::uuid,'workspace_invite_approved',${invitationId}::uuid,
    jsonb_build_object('role',${role}::text,'expiry',${expiresAt}::text)
   WHERE NOT EXISTS (
    SELECT 1 FROM "MailAudit" a
    WHERE a."organizationId"=${organizationId}::uuid AND a."targetId"=${invitationId}::uuid
      AND a.action='workspace_invite_approved'
      AND (a.metadata->>'expiry'=${expiresAt} OR a."createdAt">now()-interval '30 minutes')
   ) RETURNING id
  `)) as unknown as { id: string }[];
    return receipt[0] ? { id: receipt[0].id, email: rows[0].email } : null;
  });
  if (!claim) {
    return "unchanged";
  }
  const ar = lang === "ar";
  const subject = ar ? "دعوة إلى مساحة عمل زوكا" : "Zooka workspace invitation";
  const message = ar
    ? "سجّل الدخول بحسابك بعد تأكيد بريدك، ثم راجع الدعوة والدور قبل القبول."
    : "Sign in with your verified email to review the workspace and role before accepting.";
  // The URL contains an audit reference only. Possession grants no membership.
  const link = `${CANONICAL_APP_ORIGIN}/workspace?invite=${encodeURIComponent(claim.id)}`;
  const html = renderShell(
    subject,
    `<p>${message}</p><a href="${link}">${ar ? "مراجعة الدعوة" : "Review invitation"}</a>`,
    lang,
    CANONICAL_APP_ORIGIN
  );
  const accepted = await sendMail(claim.email, subject, html).catch(
    () => false
  );
  return accepted ? "submitted" : "unconfirmed";
}

// Membership provisioning is the same administrative boundary as onboarding.
// Require a verified account, a live approval by a current owner, exact role
// and revision. Neither the tenant nor the target user comes from form data.
function eligible(userId: string, receiptId: string) {
  return sql`FROM "Invitation" i
  JOIN "MailAudit" a ON a."targetId"=i.id AND a."organizationId"=i."organizationId"
  JOIN "OrganizationMember" m ON m."organizationId"=i."organizationId" AND m."userId"=a."userId" AND m.role='owner'
  JOIN "User" u ON u.id=${userId}::uuid AND u."emailVerifiedAt" IS NOT NULL AND lower(u.email)=lower(i.email)
  JOIN "Organization" o ON o.id=i."organizationId"
  WHERE a.id=${receiptId}::uuid AND a.action='workspace_invite_approved'
    AND i."acceptedAt" IS NULL AND i."expiresAt">now()
    AND i."expiresAt"=(a.metadata->>'expiry')::timestamp
    AND i.role IN ('member','admin') AND a.metadata->>'role'=i.role
    AND NOT EXISTS (SELECT 1 FROM "OrganizationMember" existing WHERE existing."organizationId"=i."organizationId" AND existing."userId"=u.id)`;
}

export async function reviewInvitation(userId: string, receiptId: string) {
  const rows = (await adminDb().execute(
    sql`SELECT o.name,i.role ${eligible(userId, receiptId)}`
  )) as unknown as { name: string; role: "admin" | "member" }[];
  return rows[0] ?? null;
}

export async function acceptInvitation(userId: string, receiptId: string) {
  const rows = (await adminDb().execute(sql`
  WITH approved AS (
   SELECT i.id ${eligible(userId, receiptId)} FOR UPDATE OF i
  ), consumed AS (
   UPDATE "Invitation" i SET "acceptedAt"=now() FROM approved
   WHERE approved.id=i.id AND i."acceptedAt" IS NULL
   RETURNING i."organizationId",i.role
  )
  INSERT INTO "OrganizationMember" ("organizationId","userId",role)
  SELECT "organizationId",${userId}::uuid,role FROM consumed RETURNING "userId"
 `)) as unknown as { userId: string }[];
  return rows.length === 1;
}
