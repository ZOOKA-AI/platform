import "server-only";

import postgres from "postgres";
import { z } from "zod";
import { ORPHANS_ACCOUNT_ISSUER } from "@/lib/ai/orphans/issuer";
import { SUPABASE_DATABASE_PROJECTS } from "./connection-policy";
import { attachPostgresPool, poolLifecycleOptions } from "./pool-lifecycle";
import {
  isUuid,
  type TenantRunner,
  type TenantTx,
  withTenantScope,
} from "./tenant";
import { postgresTlsOptions } from "./tls-options.mjs";

const scope = "/orphansservice";
const eventObject = z.record(z.string(), z.json());
type Data = Record<string, unknown>;
type Environment = Readonly<Record<string, string | undefined>>;
const unavailable = () => new Error("orphans_store_unavailable");

function platformProjectRefs(env: Environment) {
  const refs = new Set<string>(Object.values(SUPABASE_DATABASE_PROJECTS));
  for (const name of [
    "SUPABASE_PROJECT_REF",
    "SUPABASE_PROJECT_ID",
    "NEXT_PUBLIC_SUPABASE_PROJECT_REF",
  ]) {
    const ref = env[name];
    if (ref) {
      refs.add(ref);
    }
  }
  for (const name of [
    "SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_URL",
    "DATABASE_URL",
    "POSTGRES_URL",
    "DATABASE_URL_TENANT",
    "DATABASE_URL_PLATFORM",
    "DATABASE_URL_SERVICE",
    "DATABASE_URL_PREVIEW",
    "PRODUCTION_DATABASE_URL",
  ]) {
    const address = env[name];
    if (!address) {
      continue;
    }
    try {
      const parsed = new URL(address);
      const host = /^(?:db\.)?([a-z0-9]{20})\.supabase\.co$/.exec(
        parsed.hostname
      )?.[1];
      if (host) {
        refs.add(host);
      }
      if (/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(parsed.hostname)) {
        const pooled = /\.([a-z0-9]{20})$/.exec(
          decodeURIComponent(parsed.username)
        )?.[1];
        if (pooled) {
          refs.add(pooled);
        }
      }
    } catch {
      // A malformed configured platform location cannot establish separation.
      throw unavailable();
    }
  }
  return refs;
}

/** Pin the actual driver parameters. Neither URL query options nor libpq
 * environment variables may substitute a different host, role, DB or TLS mode. */
export function orphansDatabaseOptions(env: Environment) {
  try {
    const ref = env.ORPHANS_SUPABASE_PROJECT_REF;
    const address = env.ORPHANS_DATABASE_URL;
    const platformRefs = platformProjectRefs(env);
    if (
      !ref ||
      !/^[a-z0-9]{20}$/.test(ref) ||
      !address ||
      platformRefs.has(ref)
    ) {
      throw unavailable();
    }
    const deployment = env.VERCEL_ENV;
    if (deployment === "preview" || deployment === "production") {
      const preview = env.ORPHANS_PREVIEW_PROJECT_REF;
      const production = env.ORPHANS_PRODUCTION_PROJECT_REF;
      if (
        !preview ||
        !production ||
        !/^[a-z0-9]{20}$/.test(preview) ||
        !/^[a-z0-9]{20}$/.test(production) ||
        preview === production ||
        platformRefs.has(preview) ||
        platformRefs.has(production) ||
        ref !== (deployment === "preview" ? preview : production)
      ) {
        throw unavailable();
      }
    } else if (
      env.VERCEL === "1" ||
      (deployment && deployment !== "development")
    ) {
      throw unavailable();
    }
    const url = new URL(address);
    const rawAuthority = /^[a-z]+:\/\/([^/?#]+)/i.exec(address)?.[1];
    if (
      !rawAuthority ||
      rawAuthority.split("@").length !== 2 ||
      /[,\s%]/.test(rawAuthority.split("@")[1])
    ) {
      throw unavailable();
    }
    const host = url.hostname.toLowerCase();
    const role = decodeURIComponent(url.username);
    const direct = host === `db.${ref}.supabase.co` && role === "zooka_runtime";
    const pooled =
      /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(host) &&
      role === `zooka_runtime.${ref}`;
    if (
      (!direct && !pooled) ||
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      url.pathname !== "/postgres" ||
      !url.password ||
      url.hash ||
      !["", "5432", ...(pooled ? ["6543"] : [])].includes(url.port) ||
      [...url.searchParams].some(
        ([key, value]) => key !== "sslmode" || value !== "verify-full"
      )
    ) {
      throw unavailable();
    }
    url.search = "?sslmode=verify-full";
    const { ssl } = postgresTlsOptions(url.toString());
    if (!ssl || ssl.rejectUnauthorized !== true) {
      throw unavailable();
    }
    return {
      host,
      port: Number(url.port || "5432"),
      database: "postgres",
      username: role,
      password: decodeURIComponent(url.password),
      ssl,
      max: 3,
      prepare: false,
      connect_timeout: 5,
      ...poolLifecycleOptions(),
    };
  } catch {
    throw unavailable();
  }
}

let pool: ReturnType<typeof postgres> | undefined;
let binding: string | undefined;
function databaseRunner(): TenantRunner {
  const options = orphansDatabaseOptions(process.env);
  // Configuration changes require a fresh process; a warm pool cannot be
  // relabeled as the new project if deployment settings have changed.
  const key = JSON.stringify([
    options.host,
    options.port,
    options.username,
    options.password,
  ]);
  if (pool && binding !== key) {
    throw unavailable();
  }
  if (!pool) {
    pool = attachPostgresPool(() => postgres(options), "orphans-agent");
    binding = key;
  }
  const client = pool;
  return {
    transaction<T>(work: (tx: TenantTx) => Promise<T>) {
      return client.begin(async (sql) =>
        work({
          async query<R>(statement: string, args: unknown[] = []) {
            const rows = await sql.unsafe(statement, args as never[]);
            return { rows: rows as unknown as R[] };
          },
        })
      ) as Promise<T>;
    },
  };
}

function jsonInput(data: Data, limit: number) {
  const checked = eventObject.safeParse(data);
  if (!checked.success) {
    throw new Error("orphans_invalid_event");
  }
  const text = JSON.stringify(checked.data);
  if (Buffer.byteLength(text, "utf8") > limit) {
    throw new Error("orphans_event_too_large");
  }
  return text;
}

export async function getOrphansAgentStore(subject: string) {
  if (!/^[\w.:-]{1,128}$/.test(subject)) {
    throw unavailable();
  }
  return resolveOrphansAgentStore(subject, databaseRunner());
}

/** The injected runner is a trusted server dependency and is used by the
 * disposable database tests. HTTP callers never construct it. */
export async function resolveOrphansAgentStore(
  subject: string,
  database: TenantRunner,
  issuer: string = ORPHANS_ACCOUNT_ISSUER
) {
  if (!/^[\w.:-]{1,128}$/.test(subject) || !/^[\w.:-]{1,160}$/.test(issuer)) {
    throw unavailable();
  }
  const runner: TenantRunner = {
    transaction: (work) =>
      database.transaction(async (tx) => {
        const {
          rows: [role],
        } = await tx.query<{ allowed: boolean }>(
          `SELECT current_user = 'zooka_runtime' AND session_user = 'zooka_runtime'
           AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
           AND NOT pg_has_role(current_user, 'pg_read_all_data', 'member')
           AND NOT pg_has_role(current_user, 'pg_write_all_data', 'member')
           AND NOT EXISTS (SELECT 1 FROM pg_roles p WHERE (p.rolsuper OR p.rolbypassrls OR p.rolcreaterole)
             AND pg_has_role(current_user, p.oid, 'member')) AS allowed FROM pg_roles WHERE rolname = current_user`
        );
        if (role?.allowed !== true) {
          throw unavailable();
        }
        await tx.query(
          `SELECT set_config('app.route_scope',$1,true), set_config('app.orphans_issuer',$2,true),
        set_config('app.orphans_subject',$3,true)`,
          [scope, issuer, subject]
        );
        return work(tx);
      }),
  };
  const { rows } = await runner.transaction((tx) =>
    tx.query<{ organizationId: string; userId: string }>(
      `SELECT "organizationId","userId" FROM public."OrganizationMember" WHERE issuer = $1 AND subject = $2 LIMIT 2`,
      [issuer, subject]
    )
  );
  if (
    rows.length !== 1 ||
    !isUuid(rows[0].organizationId) ||
    !isUuid(rows[0].userId)
  ) {
    throw unavailable();
  }
  const { organizationId, userId } = rows[0];
  const owner = [scope, organizationId, userId];
  const sessionWhere =
    '"routeScope" = $1 AND "organizationId" = $2 AND "userId" = $3';
  function inSession<T>(
    sessionId: string,
    work: (tx: TenantTx, args: string[]) => Promise<T>
  ) {
    if (!isUuid(sessionId)) {
      throw unavailable();
    }
    return withTenantScope(runner, { organizationId, userId }, (tx) =>
      work(tx, [...owner, sessionId])
    );
  }
  async function appendEvent(tx: TenantTx, args: string[], event: Data) {
    const value = jsonInput(event, event.type === "source" ? 524_288 : 32_768);
    await tx.query(
      `INSERT INTO public."OrphansAgentEvent" ("routeScope","organizationId","userId","sessionId",event)
      VALUES ($1,$2,$3,$4,$5::text::json)`,
      [...args, value]
    );
  }
  return {
    organizationId,
    userId,
    runner,
    start(sessionId: string) {
      return inSession(sessionId, async (tx, args) => {
        await tx.query(
          `INSERT INTO public."OrphansAgentSession" ("routeScope","organizationId","userId",id)
          VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`,
          args
        );
        const { rows } = await tx.query(
          `SELECT 1 FROM public."OrphansAgentSession" WHERE ${sessionWhere} AND id = $4`,
          args
        );
        if (!rows.length) {
          throw unavailable();
        }
      });
    },
    history(sessionId: string) {
      return inSession(sessionId, async (tx, args) => {
        const { rows } = await tx.query<{ event: Data }>(
          `WITH latest AS MATERIALIZED (
          SELECT sequence,event FROM public."OrphansAgentEvent" e WHERE ${sessionWhere} AND "sessionId" = $4
          AND NOT EXISTS (SELECT 1 FROM public."OrphansAgentApproval" a WHERE a.id::text = e.event->>'approvalId'
            AND (a."routeScope",a."organizationId",a."userId",a."sessionId") = (e."routeScope",e."organizationId",e."userId",e."sessionId")
            AND ((e.event->>'type'='approval' AND a.approved IS NOT NULL) OR (e.event->>'type'='execution_unconfirmed' AND a.settled)))
          ORDER BY sequence DESC LIMIT 48), sized AS (
          SELECT sequence,event,sum(octet_length(event::text)) OVER (ORDER BY sequence DESC) AS bytes FROM latest)
          SELECT event FROM sized WHERE bytes <= 1048576 ORDER BY sequence`,
          args
        );
        return rows.map(({ event }) => event);
      });
    },
    append(sessionId: string, event: Data) {
      return inSession(sessionId, (tx, args) => appendEvent(tx, args, event));
    },
    propose(
      sessionId: string,
      tool: string,
      input: Data,
      title: string,
      description: string,
      details: { label: string; value: string }[] = []
    ) {
      if (
        !/^[A-Za-z0-9_]{1,128}$/.test(tool) ||
        !title.trim() ||
        title.length > 256 ||
        description.length > 4096 ||
        !z
          .array(
            z.strictObject({
              label: z.string().max(160),
              value: z.string().max(1024),
            })
          )
          .max(32)
          .safeParse(details).success
      ) {
        throw unavailable();
      }
      const value = jsonInput(input, 32_768);
      return inSession(sessionId, async (tx, args) => {
        const {
          rows: [row],
        } = await tx.query<{ id: string }>(
          `INSERT INTO public."OrphansAgentApproval"
          ("routeScope","organizationId","userId","sessionId",tool,input,title,description)
          VALUES ($1,$2,$3,$4,$5,$6::text::jsonb,$7,$8) RETURNING id`,
          [...args, tool, value, title, description]
        );
        if (!row) {
          throw unavailable();
        }
        await appendEvent(tx, args, {
          type: "approval",
          approvalId: row.id,
          title,
          description,
          details,
        });
        return row.id;
      });
    },
    decide(sessionId: string, approvalId: string, approved: boolean) {
      if (!isUuid(approvalId) || typeof approved !== "boolean") {
        throw unavailable();
      }
      return inSession(sessionId, async (tx, args) => {
        const {
          rows: [decision],
        } = await tx.query<{ tool: string; input: Data }>(
          `UPDATE public."OrphansAgentApproval" SET approved = $6
          WHERE ${sessionWhere} AND "sessionId" = $4 AND id = $5 AND approved IS NULL RETURNING tool,input`,
          [...args, approvalId, approved]
        );
        if (!decision) {
          return null;
        }
        await appendEvent(tx, args, { type: "decided", approvalId, approved });
        if (!approved) {
          return null;
        }
        await appendEvent(tx, args, {
          type: "execution_unconfirmed",
          approvalId,
          text: "اعتمد الطلب ولم تُثبت نتيجته بعد. راجع السجل قبل إعادة تنفيذ الإجراء.",
        });
        return decision;
      });
    },
    settleApproval(sessionId: string, approvalId: string, resultEvent: Data) {
      if (
        !isUuid(approvalId) ||
        !["result", "error", "text"].includes(String(resultEvent.type))
      ) {
        throw unavailable();
      }
      return inSession(sessionId, async (tx, args) => {
        const { rows } = await tx.query(
          `UPDATE public."OrphansAgentApproval" SET settled = true
          WHERE ${sessionWhere} AND "sessionId" = $4 AND id = $5 AND approved IS TRUE AND NOT settled RETURNING id`,
          [...args, approvalId]
        );
        if (!rows.length) {
          return false;
        }
        await appendEvent(tx, args, { ...resultEvent, approvalId });
        return true;
      });
    },
  };
}
