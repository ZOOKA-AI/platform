import { execFile } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { rootCertificates } from "node:tls";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SUPABASE_ROOT_CA } from "@/lib/db/tls-options.mjs";
import { withLibpqTls } from "@/scripts/release/libpq-tls.mjs";
import { requireTestFixture } from "./require-test-fixture";

const project = "aaaaaaaaaaaaaaaaaaaa";
const host = "aws-1-ap-southeast-1.pooler.supabase.com";
const pooled = `postgresql://fixture.${project}:synthetic-password@${host}:6543/postgres?sslmode=verify-full`;
const direct = `postgresql://fixture:synthetic-password@db.${project}.supabase.co:5432/postgres?sslmode=verify-full`;

afterEach(() => vi.unstubAllEnvs());

async function expectPrivatePem(path: string) {
  if (process.platform !== "win32") {
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
    expect((await stat(dirname(path))).mode & 0o777).toBe(0o700);
    return;
  }
  const { stdout } = await promisify(execFile)(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `$ErrorActionPreference = 'Stop'
     $path = $env:ZOOKA_TEST_TLS_PEM_PATH
     $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
     $directory = [IO.DirectoryInfo]::new([IO.Path]::GetDirectoryName($path)).GetAccessControl()
     if (!$directory.AreAccessRulesProtected) { throw 'Directory inherited an ACL' }
     foreach ($acl in @($directory, [IO.FileInfo]::new($path).GetAccessControl())) {
       $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
       if ($rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $sid -or
           $rules[0].AccessControlType -ne 'Allow') { throw 'Unexpected permission on CA bundle' }
     }
     Write-Output 'restricted'`,
    ],
    {
      windowsHide: true,
      env: { ...process.env, ZOOKA_TEST_TLS_PEM_PATH: path },
    }
  );
  // biome-ignore lint/suspicious/noMisplacedAssertion: This assertion runs during the Vitest case through its fixture or conditional wrapper.
  expect(stdout.trim()).toBe("restricted");
}

describe("source pg_dump CA lifecycle", () => {
  it.each([pooled, direct, pooled.replace(":6543/", ":5432/")])(
    "provides a private, complete CA bundle only during the callback: %s",
    async (url) => {
      vi.stubEnv("PGSSLROOTCERT", "/synthetic/original-root.crt");
      let path = "";
      const result = await withLibpqTls(url, async (env) => {
        expect(env).not.toBe(process.env);
        path = env?.PGSSLROOTCERT ?? "";
        expect(path).not.toBe(process.env.PGSSLROOTCERT);
        await expectPrivatePem(path);
        const pem = await readFile(path, "utf8");
        expect(pem).toBe([...rootCertificates, SUPABASE_ROOT_CA].join("\n"));
        const certificates =
          pem.match(
            /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g
          ) ?? [];
        expect(certificates).toHaveLength(rootCertificates.length + 1);
        expect(
          new X509Certificate(requireTestFixture(certificates.at(-1)))
            .fingerprint256
        ).toBe(
          "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA"
        );
        expect(pem).not.toContain("synthetic-password");
        expect(process.env.PGSSLROOTCERT).toBe("/synthetic/original-root.crt");
        return "dump-finished";
      });
      expect(result).toBe("dump-finished");
      await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(stat(dirname(path))).rejects.toMatchObject({
        code: "ENOENT",
      });
      expect(process.env.PGSSLROOTCERT).toBe("/synthetic/original-root.crt");
    }
  );

  it.each(["sync", "async"])(
    "removes the CA when the callback fails (%s)",
    async (kind) => {
      let path = "";
      const failure = new Error("synthetic dump failure");
      const work = (env: NodeJS.ProcessEnv | undefined) => {
        path = env?.PGSSLROOTCERT ?? "";
        if (kind === "sync") {
          throw failure;
        }
        return Promise.reject(failure);
      };
      await expect(withLibpqTls(pooled, work)).rejects.toBe(failure);
      await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(stat(dirname(path))).rejects.toMatchObject({
        code: "ENOENT",
      });
    }
  );

  it("keeps concurrent dump certificates isolated", async () => {
    const paths: string[] = [];
    let ready!: () => void;
    const bothStarted = new Promise<void>((resolve) => {
      ready = resolve;
    });
    await Promise.all(
      [1, 2].map(() =>
        withLibpqTls(pooled, async (env) => {
          const path = env?.PGSSLROOTCERT ?? "";
          paths.push(path);
          if (paths.length === 2) {
            ready();
          }
          await bothStarted;
          expect(new Set(paths).size).toBe(2);
          expect(await readFile(path, "utf8")).toContain(
            SUPABASE_ROOT_CA.trim()
          );
        })
      )
    );
    for (const path of paths) {
      await expect(stat(dirname(path))).rejects.toMatchObject({
        code: "ENOENT",
      });
    }
  });

  it("does not rewrite an explicit libpq CA choice in the URL", async () => {
    const url = `${pooled}&sslrootcert=%2Fsynthetic%2Fexplicit-root.crt`;
    await withLibpqTls(url, async (env) => {
      expect(new URL(url).searchParams.get("sslrootcert")).toBe(
        "/synthetic/explicit-root.crt"
      );
      expect(env?.PGSSLROOTCERT).not.toBe("/synthetic/explicit-root.crt");
      expect(await readFile(env?.PGSSLROOTCERT ?? "", "utf8")).toContain(
        SUPABASE_ROOT_CA.trim()
      );
    });
  });

  it.each([
    undefined,
    "not-a-url",
    pooled.replace("postgresql:", "https:"),
    pooled.replace(host, `${host}.invalid`),
    pooled.replace(host, `extra.${host}`),
    pooled.replace(host, "localhost"),
    pooled.replace("sslmode=verify-full", "sslmode=require"),
    pooled.replace("sslmode=verify-full", "sslmode=disable"),
    pooled.replace("?sslmode=verify-full", ""),
    `${pooled}&sslmode=disable`,
    `${pooled}&host=other.invalid`,
    `${pooled}&user=other`,
    pooled.replace("synthetic-password", "synthetic@untrusted"),
  ])(
    "preserves the child environment for unmatched/rejected URL %s",
    async (url) => {
      vi.stubEnv("PGSSLROOTCERT", "/synthetic/existing-root.crt");
      const work = vi.fn((env: NodeJS.ProcessEnv | undefined) => {
        expect(env).toBeUndefined();
        return "unchanged";
      });
      await expect(withLibpqTls(url, work)).resolves.toBe("unchanged");
      expect(work).toHaveBeenCalledOnce();
      expect(process.env.PGSSLROOTCERT).toBe("/synthetic/existing-root.crt");
    }
  );
});
