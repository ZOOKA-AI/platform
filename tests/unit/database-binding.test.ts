import postgres from "postgres";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  assertDatabaseBinding,
  DatabaseBindingError,
  type DatabaseChannel,
  primaryDatabaseUrl,
  SUPABASE_DATABASE_PROJECTS,
  sameDatabaseTarget,
} from "@/lib/db/connection-policy";
import {
  PlatformUnavailable,
  platformDatabaseUrl,
  withPlatformClient,
} from "@/lib/db/platform-client";

const channels: DatabaseChannel[] = [
  "main",
  "alias",
  "tenant",
  "service",
  "platform",
];
const { production, preview } = SUPABASE_DATABASE_PROJECTS;
const direct = (project: string, user = "zooka_app") =>
  `postgresql://${user}:synthetic-password@db.${project}.supabase.co:5432/postgres?sslmode=require`;
const pooled = (project: string, user = "zooka_runtime") =>
  `postgresql://${user}.${project}:synthetic-password@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require`;
const sessionPooled = (project: string, user = "zooka_platform") =>
  pooled(project, user).replace(":6543/", ":5432/");

afterEach(() => vi.unstubAllEnvs());

describe("deployed Supabase identities", () => {
  it("requires the dedicated authenticator on the same database as settings", () => {
    const env = { VERCEL_ENV: "preview" };
    const auth = pooled(preview, "zooka_account_auth_v1");
    expect(assertDatabaseBinding(auth, "account_auth", env)).toBe(auth);
    expect(sameDatabaseTarget(auth, direct(preview, "zooka_service"))).toBe(
      true
    );
    expect(sameDatabaseTarget(auth, direct(production, "zooka_service"))).toBe(
      false
    );
    expect(() =>
      assertDatabaseBinding(
        pooled(preview, "zooka_service"),
        "account_auth",
        env
      )
    ).toThrow(/wrong_role/);
    expect(() =>
      assertDatabaseBinding(
        pooled(production, "zooka_account_auth_v1"),
        "account_auth",
        env
      )
    ).toThrow(/wrong_environment/);
  });

  for (const channel of channels) {
    it(`${channel} accepts its direct and pooled project, refusing the other environment`, () => {
      for (const [environment, own, other] of [
        ["production", production, preview],
        ["preview", preview, production],
      ]) {
        const env = { VERCEL_ENV: environment };
        for (const url of [
          direct(own),
          channel === "platform" ? sessionPooled(own) : pooled(own),
        ]) {
          expect(assertDatabaseBinding(url, channel, env)).toBe(url);
        }
        for (const url of [direct(other), pooled(other)]) {
          expect(() => assertDatabaseBinding(url, channel, env)).toThrow(
            DatabaseBindingError
          );
        }
      }
    });
  }

  it("recognizes an encoded pooled username without trusting incidental ref strings", () => {
    const env = { VERCEL_ENV: "preview" };
    const encoded = pooled(preview).replace(
      `zooka_runtime.${preview}`,
      `zooka_runtime%2E${preview}`
    );
    expect(assertDatabaseBinding(encoded, "tenant", env)).toBe(encoded);
    for (const url of [
      `postgresql://user:${preview}@ep-legacy.eu-central-1.aws.neon.tech/postgres`,
      `postgresql://user:synthetic@aws-0-eu-central-1.pooler.supabase.com/postgres?project=${preview}`,
      `postgresql://user:synthetic@db.${preview}.supabase.co.evil.invalid/postgres`,
      `postgresql://user:synthetic@db.${production}.supabase.co/postgres?project=${preview}`,
      `postgresql://user:synthetic@127.0.0.1/postgres?project=${preview}`,
    ]) {
      expect(() => assertDatabaseBinding(url, "tenant", env)).toThrow(
        /wrong_environment/
      );
    }
  });

  it("rejects driver identity overrides, a different database, and unsupported ports", () => {
    const env = { VERCEL_ENV: "preview" };
    for (const option of [
      "host",
      "hostaddr",
      "port",
      "database",
      "dbname",
      "user",
      "username",
      "password",
      "options",
      "HOST",
    ]) {
      expect(() =>
        assertDatabaseBinding(`${direct(preview)}&${option}=other`, "main", env)
      ).toThrow(/wrong_environment/);
    }
    expect(() =>
      assertDatabaseBinding(
        direct(preview).replace("/postgres?", "/another?"),
        "main",
        env
      )
    ).toThrow(/wrong_environment/);
    expect(() =>
      assertDatabaseBinding(
        direct(preview).replace("/postgres?", "/post%67res?"),
        "main",
        env
      )
    ).toThrow(/wrong_environment/);
    expect(() =>
      assertDatabaseBinding(
        direct(preview).replace(":5432/", ":1234/"),
        "main",
        env
      )
    ).toThrow(/wrong_environment/);
    expect(() =>
      assertDatabaseBinding(direct(preview).replace(":5432/", "/"), "main", {
        ...env,
        PGPORT: "1234",
      })
    ).toThrow(/wrong_environment/);
  });

  it("rejects authorities parsed differently by postgres.js, while preserving encoded credentials", async () => {
    for (const separator of [",", "%2C"]) {
      const dangerous = `postgresql://user:p@db.${production}.supabase.co${separator}ignored@db.${preview}.supabase.co:5432/postgres`;
      // This would be unsafe to give the driver: it sees the FIRST raw @ and
      // resolves the production hostname, although WHATWG URL sees Preview.
      const candidate = postgres(dangerous);
      expect(candidate.options.host).toContain(`db.${production}.supabase.co`);
      await candidate.end();
      expect(() =>
        assertDatabaseBinding(dangerous, "main", { VERCEL_ENV: "preview" })
      ).toThrow(/invalid_url/);
    }
    const encoded = direct(preview).replace(
      "synthetic-password",
      "synthetic%40with%2Cpunctuation"
    );
    const candidate = postgres(
      assertDatabaseBinding(encoded, "main", { VERCEL_ENV: "preview" })
    );
    expect(candidate.options.host).toEqual([`db.${preview}.supabase.co`]);
    await candidate.end();
  });

  it("requires a session pooler for platform advisory locks", () => {
    const env = { VERCEL_ENV: "preview" };
    expect(() =>
      assertDatabaseBinding(pooled(preview), "platform", env)
    ).toThrow(/session_pool_required/);
    expect(assertDatabaseBinding(sessionPooled(preview), "platform", env)).toBe(
      sessionPooled(preview)
    );
    const defaultPort = direct(preview).replace(":5432/", "/");
    expect(assertDatabaseBinding(defaultPort, "platform", env)).toBe(
      defaultPort
    );
    expect(() =>
      assertDatabaseBinding(defaultPort, "platform", { ...env, PGPORT: "6543" })
    ).toThrow(/session_pool_required/);
  });

  it("requires deployment metadata for the canonical projects, without blocking local CI", () => {
    for (const env of [
      {},
      { VERCEL_ENV: "development" },
      { VERCEL: "1" },
      { VERCEL_ENV: "misspelled" },
    ]) {
      for (const url of [direct(production), pooled(preview)]) {
        expect(() => assertDatabaseBinding(url, "main", env)).toThrow(
          /environment_required/
        );
      }
    }
    const local = "postgresql://ci:synthetic@127.0.0.1:5432/ci_test";
    expect(assertDatabaseBinding(local, "tenant", {})).toBe(local);
    expect(() => assertDatabaseBinding(local, "main", { VERCEL: "1" })).toThrow(
      /environment_required/
    );
  });

  it("never includes credential or URL contents in a binding error", () => {
    for (const url of [
      "postgresql://synthetic-secret@[invalid",
      pooled(production),
      "https://synthetic-secret@example.test",
    ]) {
      let thrown: unknown;
      try {
        assertDatabaseBinding(url, "service", { VERCEL_ENV: "preview" });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(DatabaseBindingError);
      expect(String(thrown)).not.toMatch(
        /synthetic|supabase|example\.test|postgresql|https:\/\//
      );
    }
  });
});

describe("main alias and scheduler fallback", () => {
  it("validates a latent alias even while DATABASE_URL takes precedence", () => {
    const primary = direct(preview);
    const env = {
      VERCEL_ENV: "preview",
      DATABASE_URL: primary,
      POSTGRES_URL: "postgresql://legacy@ep-legacy.neon.tech/postgres",
    };
    expect(() => primaryDatabaseUrl(env)).toThrow(
      /database_binding_alias_wrong_environment/
    );
    expect(primaryDatabaseUrl({ ...env, POSTGRES_URL: pooled(preview) })).toBe(
      primary
    );
    expect(
      primaryDatabaseUrl({
        VERCEL_ENV: "preview",
        POSTGRES_URL: pooled(preview),
      })
    ).toBe(pooled(preview));
    expect(() => primaryDatabaseUrl({ VERCEL_ENV: "preview" })).toThrow(
      /connection_required/
    );
    expect(
      primaryDatabaseUrl({
        DATABASE_URL: "postgresql://localhost/ci",
        POSTGRES_URL: "postgresql://localhost/legacy_ci",
      })
    ).toBe("postgresql://localhost/ci");
  });

  it("checks the scheduler's explicit connection and flag-off primary fallback", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("DATABASE_URL_PLATFORM", sessionPooled(preview));
    expect(platformDatabaseUrl()).toBe(process.env.DATABASE_URL_PLATFORM);
    vi.stubEnv("DATABASE_URL_PLATFORM", pooled(production, "zooka_platform"));
    expect(() => platformDatabaseUrl()).toThrow(PlatformUnavailable);

    vi.stubEnv("DATABASE_URL_PLATFORM", undefined);
    vi.stubEnv("TENANT_RLS_ENABLED", "off");
    vi.stubEnv("DATABASE_URL", direct(production));
    vi.stubEnv("POSTGRES_URL", undefined);
    expect(() => platformDatabaseUrl()).toThrow(/wrong_environment/);
    vi.stubEnv("DATABASE_URL", direct(preview));
    expect(platformDatabaseUrl()).toBe(process.env.DATABASE_URL);
    vi.stubEnv("DATABASE_URL", pooled(preview));
    expect(platformDatabaseUrl()).toBe(sessionPooled(preview, "zooka_runtime"));
    vi.stubEnv("TENANT_RLS_ENABLED", "on");
    expect(platformDatabaseUrl()).toBeNull();
  });

  it.each(["production", "preview"] as const)(
    "uses the %s primary pooler's session port without changing credentials",
    async (environment) => {
      const project = SUPABASE_DATABASE_PROJECTS[environment];
      const primary = pooled(project, "zooka_app")
        .replace(`zooka_app.${project}`, `zooka%5Fapp%2E${project}`)
        .replace(
          "synthetic-password",
          "synthetic%40with%2Cpunctuation%3A6543%2Fpostgres"
        );
      vi.stubEnv("VERCEL_ENV", environment);
      vi.stubEnv("TENANT_RLS_ENABLED", "off");
      vi.stubEnv("DATABASE_URL_PLATFORM", undefined);
      vi.stubEnv("DATABASE_URL", primary);
      vi.stubEnv("POSTGRES_URL", undefined);

      expect(platformDatabaseUrl()).toBe(
        primary.replace(":6543/postgres", ":5432/postgres")
      );
      // postgres.js is lazy: inspect its real connection options without querying
      // either hosted database. The callback's client is closed by the wrapper.
      await withPlatformClient(async (client) => {
        expect(client.options.host).toEqual([
          "aws-0-eu-central-1.pooler.supabase.com",
        ]);
        expect(client.options.port).toEqual([5432]);
        expect(client.options.user).toBe(`zooka_app.${project}`);
        expect(client.options.pass).toBe(
          "synthetic@with,punctuation:6543/postgres"
        );
        expect(client.options.database).toBe("postgres");
        expect(client.options.max).toBe(1);
        expect(client.options.idle_timeout).toBe(0);
        expect(client.options.max_lifetime).toBe(0);
      });
    }
  );

  it("never converts an explicit platform URL, direct host, mismatched project or legacy alias", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("TENANT_RLS_ENABLED", "off");
    vi.stubEnv("DATABASE_URL_PLATFORM", pooled(preview, "zooka_platform"));
    expect(() => platformDatabaseUrl()).toThrow(/session_pool_required/);
    vi.stubEnv("DATABASE_URL_PLATFORM", undefined);
    vi.stubEnv("POSTGRES_URL", undefined);
    vi.stubEnv("DATABASE_URL", direct(preview).replace(":5432/", ":6543/"));
    expect(() => platformDatabaseUrl()).toThrow(/session_pool_required/);
    vi.stubEnv("DATABASE_URL", pooled(production));
    expect(() => platformDatabaseUrl()).toThrow(
      /database_binding_main_wrong_environment/
    );
    vi.stubEnv("DATABASE_URL", pooled(preview));
    vi.stubEnv(
      "POSTGRES_URL",
      "postgresql://legacy@ep-legacy.neon.tech:6543/postgres"
    );
    expect(() => platformDatabaseUrl()).toThrow(
      /database_binding_alias_wrong_environment/
    );
  });

  it("preserves a local direct connection with an implicit port", () => {
    vi.stubEnv("VERCEL", undefined);
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("TENANT_RLS_ENABLED", "off");
    vi.stubEnv("DATABASE_URL_PLATFORM", undefined);
    vi.stubEnv(
      "DATABASE_URL",
      "postgresql://local:synthetic@127.0.0.1/ci_test"
    );
    vi.stubEnv("POSTGRES_URL", undefined);
    expect(platformDatabaseUrl()).toBe(process.env.DATABASE_URL);
  });
});
