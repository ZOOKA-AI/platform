import { describe, expect, it } from "vitest";
import { SUPABASE_DATABASE_PROJECTS } from "../../lib/db/connection-policy";
import { selfhostDatabaseConnection } from "../../scripts/selfhost/database-connection";

const qa = SUPABASE_DATABASE_PROJECTS.preview;
const prod = SUPABASE_DATABASE_PROJECTS.production;
const direct = (ref: string, mode: string) =>
  `postgres://worker@db.${ref}.supabase.co/postgres?sslmode=${mode}`;

describe("standalone worker and health database selection", () => {
  it("preserves the Compose connection and legacy alias fallback", () => {
    const url = "postgres://worker@postgres/app";
    expect(
      selfhostDatabaseConnection({ DATABASE_URL: "", POSTGRES_URL: url })
    ).toEqual({ url, tls: {} });
  });
  it("uses the checked CA and hostname verification on direct and pooled QA", () => {
    for (const url of [
      direct(qa, "verify-full"),
      `postgres://worker.${qa}@aws-1-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
    ]) {
      const connection = selfhostDatabaseConnection({
        DATABASE_URL: url,
        VERCEL_ENV: "preview",
      });
      expect(connection.url).toBe(url);
      expect(connection.tls.ssl?.rejectUnauthorized).toBe(true);
      expect(connection.tls.ssl?.ca).toBeDefined();
    }
  });
  it("rejects production in QA even if it is only the legacy alias", () => {
    const env = {
      VERCEL_ENV: "preview",
      DATABASE_URL: direct(qa, "verify-full"),
      POSTGRES_URL: direct(prod, "verify-full"),
    };
    expect(() => selfhostDatabaseConnection(env)).toThrow("wrong_environment");
    expect(() =>
      selfhostDatabaseConnection({ ...env, DATABASE_URL: env.POSTGRES_URL })
    ).toThrow("wrong_environment");
  });
  it("requires explicit cloud scope and verified TLS before creating a client", () => {
    expect(() =>
      selfhostDatabaseConnection({ DATABASE_URL: direct(qa, "verify-full") })
    ).toThrow("environment_required");
    for (const mode of [
      "disable",
      "require",
      "prefer",
      "verify-full&sslmode=require",
    ]) {
      expect(() =>
        selfhostDatabaseConnection({
          VERCEL_ENV: "preview",
          DATABASE_URL: direct(qa, mode),
        })
      ).toThrow("verify_full_required");
    }
  });
});
