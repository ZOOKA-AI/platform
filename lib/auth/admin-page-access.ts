import { isUserId, platformRoleSatisfies } from "./platform-role-policy";

export function isAdminPagePath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

const forbiddenPage =
  '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>403 · ZOOKA</title></head><body><main><h1>هذه اللوحة لإدارة المنصة فقط.</h1><p lang="en" dir="ltr">This command center is for platform administrators only.</p><p>403</p><a href="/workspace/home">العودة إلى مساحة العمل / Workspace</a></main></body></html>';

/** A status-only front gate. The layout, pages and APIs must still authorize their own reads. */
export async function adminPageDenial(
  pathname: string,
  actorId: unknown,
  readRole: (userId: string) => Promise<unknown>,
  auditDenied?: (userId: string | null) => Promise<void>
): Promise<Response | null> {
  if (!isAdminPagePath(pathname)) {
    return null;
  }
  const userId = isUserId(actorId) ? actorId : null;
  let role: unknown = null;
  try {
    if (userId) {
      role = await readRole(userId);
    }
  } catch {
    // An unavailable role lookup must never grant access.
  }
  if (userId && platformRoleSatisfies(role, "admin")) {
    return null;
  }
  try {
    await auditDenied?.(userId);
  } catch {
    // An audit failure cannot turn a refusal into an allow.
  }
  return new Response(forbiddenPage, {
    status: 403,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
