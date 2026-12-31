import "server-only";

import { SUPABASE_DATABASE_PROJECTS } from "@/lib/db/connection-policy";

interface WorkspaceSession {
  organizationId: string;
  role: string;
  session: { user: { id: string }; expires?: string };
}

export function matchesToolSession(
  admitted: WorkspaceSession,
  current: WorkspaceSession | null
): boolean {
  return (
    current !== null &&
    current.session.user.id === admitted.session.user.id &&
    current.organizationId === admitted.organizationId &&
    current.role === admitted.role &&
    (!current.session.expires ||
      Date.parse(current.session.expires) > Date.now())
  );
}

/** The web app uses its signed Auth.js session. A supplied Supabase bearer must
 * additionally belong to that same account. Ask Auth for the user; never trust
 * a decoded JWT, an email match, or a user ID from the request body. */
export async function hasValidSupabaseIdentity(
  request: Request,
  userId: string
): Promise<boolean> {
  const authorization = request.headers.get("authorization");
  if (authorization === null) {
    return true;
  }
  if (
    !/^Bearer [A-Za-z0-9_.-]+$/i.test(authorization) ||
    authorization.length > 8192
  ) {
    return false;
  }

  const base = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey =
    process.env.SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!base || !publicKey) {
    return false;
  }
  try {
    const url = new URL(base);
    const env = process.env.VERCEL_ENV;
    const project =
      env === "production" || env === "preview"
        ? SUPABASE_DATABASE_PROJECTS[env]
        : undefined;
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/" ||
      !/^[a-z0-9]+\.supabase\.co$/.test(url.hostname) ||
      (project && url.hostname !== `${project}.supabase.co`)
    ) {
      return false;
    }

    // This is the Auth endpoint used by supabase.auth.getUser(jwt).
    const result = await fetch(new URL("/auth/v1/user", url), {
      headers: { authorization, apikey: publicKey },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(5000)]),
    });
    if (!result.ok) {
      return false;
    }
    const user: unknown = await result.json();
    return (
      typeof user === "object" &&
      user !== null &&
      "id" in user &&
      user.id === userId
    );
  } catch {
    return false;
  }
}
