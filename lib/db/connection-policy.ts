/**
 * Bind deployed database connections to the owner's two existing Supabase
 * projects. The project lives in the direct hostname, or in the pooler username;
 * a project ref appearing in a password/query string is not an identity proof.
 *
 * Local PostgreSQL and self-hosted installs keep their own connection settings.
 * Neither canonical cloud database is available without an explicit deployment
 * environment, so a local test cannot accidentally operate on production.
 */
export const SUPABASE_DATABASE_PROJECTS = {
  production: "krzfrsaquvmwctsajhlm",
  preview: "bylfizytgayoefuyliix",
} as const;

type DatabaseEnvironment = Readonly<Record<string, string | undefined>>;
export type DatabaseChannel =
  | "main"
  | "alias"
  | "tenant"
  | "service"
  | "platform"
  | "approval_reporter"
  | "account_auth";

export class DatabaseBindingError extends Error {
  constructor(channel: DatabaseChannel, reason: string) {
    // Never include URL, hostname, username, password, or driver error details.
    super(`database_binding_${channel}_${reason}`);
    this.name = "DatabaseBindingError";
  }
}

const IDENTITY_OPTIONS = new Set([
  "host",
  "hostaddr",
  "port",
  "database",
  "dbname",
  "user",
  "username",
  "password",
  "options",
]);

const TIMEOUT_OPTIONS = new Set([
  "connect_timeout",
  "statement_timeout",
  "lock_timeout",
]);

/** Use after validating the binding. URL options take precedence in postgres.js. */
export function hasDatabaseTimeoutOptions(url: string): boolean {
  return [...new URL(url).searchParams.keys()].some((key) =>
    TIMEOUT_OPTIONS.has(key.toLowerCase())
  );
}

function connectionIdentity(url: string, channel: DatabaseChannel) {
  try {
    // postgres.js splits the authority at the FIRST raw @, while WHATWG URL
    // uses the last one. Requiring canonical userinfo prevents a URL which we
    // validate as Preview from becoming a multi-host production URL in the driver.
    // Credentials may still contain properly percent-encoded @ and commas.
    const authority = /^[a-z]+:\/\/([^/?#]*)/i.exec(url)?.[1];
    if (!authority || (authority.match(/@/g)?.length ?? 0) > 1) {
      throw new Error("Invalid database authority");
    }
    const rawHost = authority.slice(authority.indexOf("@") + 1);
    if (/[%,\s]/.test(rawHost)) {
      throw new Error("Invalid database host");
    }
    const parsed = new URL(url);
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
      throw new Error("Unsupported database protocol");
    }
    const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
    const username = decodeURIComponent(parsed.username);
    // postgres.js uses the pathname as-is for the startup database parameter.
    const database = parsed.pathname;
    if (
      parsed.hash ||
      hostname.includes(",") ||
      [...(hostname + username + database)].some(
        (character) => character.charCodeAt(0) <= 32
      )
    ) {
      throw new Error("Invalid database identity");
    }
    const direct = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(hostname);
    const pooled = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(hostname);
    const pooledUser = /^(.+)\.([a-z0-9]{20})$/.exec(username);
    const project = direct?.[1] ?? (pooled ? pooledUser?.[2] : undefined);
    const role = pooled ? pooledUser?.[1] : username;
    const overridesIdentity = [...parsed.searchParams.keys()].some((key) =>
      IDENTITY_OPTIONS.has(key.toLowerCase())
    );
    return {
      project,
      role,
      hostname,
      database,
      port: parsed.port,
      overridesIdentity,
    };
  } catch {
    throw new DatabaseBindingError(channel, "invalid_url");
  }
}

/** Compare database identity across connections with different credentials. */
export function sameDatabaseTarget(left: string, right: string): boolean {
  const a = connectionIdentity(left, "approval_reporter");
  const b = connectionIdentity(right, "platform");
  if (
    !a.database ||
    a.database === "/" ||
    a.database !== b.database ||
    a.overridesIdentity ||
    b.overridesIdentity
  ) {
    return false;
  }
  if (a.project || b.project) {
    return a.project === b.project;
  }
  return (
    a.hostname === b.hostname &&
    (a.port || process.env.PGPORT || "5432") ===
      (b.port || process.env.PGPORT || "5432")
  );
}

/** Validate before constructing any deployed postgres.js client. */
export function assertDatabaseBinding(
  url: string,
  channel: DatabaseChannel,
  env: DatabaseEnvironment = process.env
): string {
  const identity = connectionIdentity(url, channel);
  if (channel === "account_auth" && identity.role !== "zooka_account_auth_v1") {
    throw new DatabaseBindingError(channel, "wrong_role");
  }
  if (identity.overridesIdentity) {
    throw new DatabaseBindingError(channel, "wrong_environment");
  }
  const environment = env.VERCEL_ENV;
  const expected =
    environment === "production" || environment === "preview"
      ? SUPABASE_DATABASE_PROJECTS[environment]
      : undefined;

  if (expected) {
    const port = identity.port || env.PGPORT || "5432";
    if (
      identity.project !== expected ||
      !identity.role ||
      identity.database !== "/postgres" ||
      (port !== "5432" && port !== "6543")
    ) {
      throw new DatabaseBindingError(channel, "wrong_environment");
    }
    if (channel === "platform" && port !== "5432") {
      throw new DatabaseBindingError(channel, "session_pool_required");
    }
    return url;
  }

  // A hosted deployment with missing/unknown environment metadata must never
  // fall through to the permissive local-development behavior.
  if (env.VERCEL === "1" || (environment && environment !== "development")) {
    throw new DatabaseBindingError(channel, "environment_required");
  }
  if (
    Object.values(SUPABASE_DATABASE_PROJECTS).some(
      (ref) => ref === identity.project
    )
  ) {
    throw new DatabaseBindingError(channel, "environment_required");
  }
  return url;
}

/**
 * DATABASE_URL keeps precedence, but a configured legacy alias must pass the
 * same deployment binding. Removing the primary must not revive an old Neon DB.
 */
export function primaryDatabaseUrl(
  env: DatabaseEnvironment = process.env
): string | undefined {
  const primary = env.DATABASE_URL;
  const alias = env.POSTGRES_URL;
  if (primary) {
    assertDatabaseBinding(primary, "main", env);
  }
  if (alias) {
    assertDatabaseBinding(alias, "alias", env);
  }
  const selected = primary ?? alias;
  if (
    !selected &&
    (env.VERCEL === "1" ||
      env.VERCEL_ENV === "production" ||
      env.VERCEL_ENV === "preview")
  ) {
    throw new DatabaseBindingError("main", "connection_required");
  }
  return selected;
}
