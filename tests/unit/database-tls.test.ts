import { X509Certificate } from "node:crypto";
import { createSecureContext, rootCertificates } from "node:tls";
import postgres from "postgres";
import type { ExpectStatic } from "vitest";
import { describe, expect, it } from "vitest";

import { postgresTlsOptions, SUPABASE_ROOT_CA } from "@/lib/db/tls-options.mjs";

const project = "aaaaaaaaaaaaaaaaaaaa";
const directHost = `db.${project}.supabase.co`;
const poolerHost = "aws-0-eu-central-1.pooler.supabase.com";
const direct = (query = "sslmode=verify-full") =>
  `postgresql://fixture:synthetic-password@${directHost}:5432/postgres?${query}`;
const pooled = (port = 6543) =>
  `postgresql://fixture.${project}:synthetic-password@${poolerHost}:${port}/postgres?pgbouncer=true&sslmode=verify-full`;

function strictSsl(expect: ExpectStatic, url = direct()) {
  const options = postgresTlsOptions(url);
  expect(options).toHaveProperty("ssl");
  if (!options.ssl) {
    throw new Error("Expected strict Supabase TLS options");
  }
  expect(options.ssl.rejectUnauthorized).toBe(true);
  return options.ssl;
}

describe("Supabase verify-full TLS options", () => {
  it.each([
    ["direct", direct(), directHost, 5432],
    [
      "postgres protocol",
      direct().replace("postgresql:", "postgres:"),
      directHost,
      5432,
    ],
    ["transaction pooler", pooled(), poolerHost, 6543],
    ["session pooler", pooled(5432), poolerHost, 5432],
  ] as const)(
    "preserves the real driver hostname for %s",
    async (_name, url, host, port) => {
      const ssl = strictSsl(expect, url);
      // postgres.js is lazy: parsing these synthetic URLs opens no connection.
      // No tagged SQL query, reserve(), or listen() is invoked in this suite.
      const client = postgres(url, { ...postgresTlsOptions(url), max: 1 });
      try {
        expect(client.options.host).toEqual([host]);
        expect(client.options.port).toEqual([port]);
        expect(client.options.ssl).toEqual(ssl);
        expect(client.options.database).toBe("postgres");
        // The driver derives SNI from its socket host; do not replace that host or
        // Node's certificate/hostname verifier with a helper-supplied override.
        for (const field of [
          "servername",
          "checkServerIdentity",
          "socket",
          "secureContext",
        ]) {
          expect(Object.hasOwn(ssl, field), field).toBe(false);
        }
      } finally {
        await client.end();
      }
    }
  );

  it("retains Node's built-in roots and adds the bundled public Supabase CA", () => {
    const ssl = strictSsl(expect);
    expect(ssl.ca).toEqual([...rootCertificates, SUPABASE_ROOT_CA]);
    expect(() => createSecureContext(ssl)).not.toThrow();
  });

  it("bundles the expected, currently valid, self-signed CA certificate", () => {
    const certificate = new X509Certificate(SUPABASE_ROOT_CA);
    expect(certificate.fingerprint256).toBe(
      "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA"
    );
    expect(certificate.ca).toBe(true);
    expect(certificate.subject).toBe(certificate.issuer);
    expect(certificate.verify(certificate.publicKey)).toBe(true);
    expect(Date.parse(certificate.validFrom)).toBeLessThan(Date.now());
    expect(Date.parse(certificate.validTo)).toBeGreaterThan(Date.now());
  });

  it("keeps encoded credential punctuation out of hostname recognition", async () => {
    const url = pooled()
      .replace(`fixture.${project}`, `fixture%2E${project}`)
      .replace("synthetic-password", "synthetic%40with%2Cpunctuation");
    strictSsl(expect, url);
    const client = postgres(url, { ...postgresTlsOptions(url), max: 1 });
    try {
      expect(client.options.host).toEqual([poolerHost]);
      expect(client.options.user).toBe(`fixture.${project}`);
      expect(client.options.pass).toBe("synthetic@with,punctuation");
      expect(client.options.ssl).toEqual(strictSsl(expect, url));
    } finally {
      await client.end();
    }
  });

  it.each([
    ["no SSL query", ""],
    ["require", "sslmode=require"],
    ["allow", "sslmode=allow"],
    ["prefer", "sslmode=prefer"],
    ["disable", "sslmode=disable"],
    ["verify-ca", "sslmode=verify-ca"],
    ["ssl alias only", "ssl=verify-full"],
  ] as const)(
    "leaves the driver's existing %s behavior unchanged",
    async (_name, query) => {
      const url = direct(query);
      const extra = postgresTlsOptions(url);
      expect(extra).toEqual({});
      // An own ssl: undefined property would override the URL in postgres.js.
      expect(Object.hasOwn(extra, "ssl")).toBe(false);
      const original = postgres(url, { max: 1 });
      const decorated = postgres(url, { ...extra, max: 1 });
      try {
        expect(decorated.options.ssl).toEqual(original.options.ssl);
        expect(decorated.options.host).toEqual(original.options.host);
      } finally {
        await Promise.all([original.end(), decorated.end()]);
      }
    }
  );

  it("matches postgres.js last-value semantics for duplicate sslmode parameters", async () => {
    for (const [query, enabled] of [
      ["sslmode=require&sslmode=verify-full", true],
      ["sslmode=verify-full&sslmode=require", false],
      ["sslmode=verify-full&sslmode=disable", false],
      ["sslmode=verify-full&sslmode=", false],
    ] as const) {
      const url = direct(query);
      const original = postgres(url, { max: 1 });
      const decorated = postgres(url, { ...postgresTlsOptions(url), max: 1 });
      try {
        if (enabled) {
          expect(original.options.ssl).toBe("verify-full");
          expect(decorated.options.ssl).toEqual(strictSsl(expect, url));
        } else {
          expect(postgresTlsOptions(url)).toEqual({});
          expect(Object.hasOwn(postgresTlsOptions(url), "ssl")).toBe(false);
          expect(decorated.options.ssl).toEqual(original.options.ssl);
        }
      } finally {
        await Promise.all([original.end(), decorated.end()]);
      }
    }
  });

  it.each([
    ["missing URL", undefined],
    ["null URL", null],
    ["empty URL", ""],
    ["invalid URL", "not-a-postgres-url"],
    ["invalid authority", "postgresql://fixture:synthetic@[invalid"],
    ["non-PostgreSQL protocol", direct().replace("postgresql:", "https:")],
    ["localhost", direct().replace(directHost, "localhost")],
    ["IP literal", direct().replace(directHost, "127.0.0.1")],
    [
      "direct-host suffix lookalike",
      direct().replace(directHost, `${directHost}.attacker.test`),
    ],
    [
      "direct-host extra label",
      direct().replace(directHost, `extra.${directHost}`),
    ],
    [
      "wrong project-reference length",
      direct().replace(project, `${project}a`),
    ],
    [
      "pooler suffix lookalike",
      pooled().replace(poolerHost, `${poolerHost}.attacker.test`),
    ],
    ["pooler extra label", pooled().replace(poolerHost, `extra.${poolerHost}`)],
    ["bare pooler domain", pooled().replace(poolerHost, "pooler.supabase.com")],
    [
      "multiple raw @ signs",
      direct().replace("synthetic-password", "synthetic@other"),
    ],
    [
      "multiple raw hosts",
      direct().replace(directHost, `${directHost},other.invalid`),
    ],
    ["encoded hostname", direct().replace("@db.", "@%64b.")],
    [
      "raw hostname whitespace",
      direct().replace(directHost, `${directHost}\t`),
    ],
  ] as const)("adds no trust for %s", (_name, url) => {
    const options = postgresTlsOptions(url);
    expect(options).toEqual({});
    expect(Object.hasOwn(options, "ssl")).toBe(false);
  });

  it.each([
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
    "%68ost",
  ])(
    "adds no trust when query parameter %s can override connection identity",
    (key) => {
      const options = postgresTlsOptions(`${direct()}&${key}=other`);
      expect(options).toEqual({});
      expect(Object.hasOwn(options, "ssl")).toBe(false);
    }
  );
});
