import { execFile } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { postgresTlsOptions } from "../../lib/db/tls-options.mjs";

const run = promisify(execFile);

async function protectDirectory(directory) {
  if (process.platform !== "win32") {
    await chmod(directory, 0o700);
    return;
  }

  const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const { stdout } = await run(
    join(system32, "whoami.exe"),
    ["/user", "/fo", "csv", "/nh"],
    {
      windowsHide: true,
    }
  );
  const sid = /"(S-1-\d+(?:-\d+)+)"\s*$/.exec(stdout)?.[1];
  if (!sid) {
    throw new Error("libpq_tls_windows_sid_missing");
  }
  await run(
    join(system32, "icacls.exe"),
    [directory, "/grant:r", `*${sid}:(OI)(CI)F`, "/inheritance:r"],
    { windowsHide: true }
  );
}

/**
 * libpq tools do not use Node's TLS options. Give only the source pg_dump
 * process the same CA bundle, keeping the URL's verify-full mode
 * and hostname verification. Other URLs retain their existing environment.
 * An explicit sslrootcert in the URL retains libpq's normal precedence over
 * PGSSLROOTCERT. The public PEM exists only while the callback runs; no
 * credential is written.
 *
 * @template T
 * @param {string | null | undefined} connectionString
 * @param {(env: NodeJS.ProcessEnv | undefined) => Promise<T> | T} work
 * @returns {Promise<T>}
 */
export async function withLibpqTls(connectionString, work) {
  const { ssl } = postgresTlsOptions(connectionString);
  if (!ssl) {
    return work(undefined);
  }
  const pem = Array.isArray(ssl.ca) ? ssl.ca.join("\n") : ssl.ca;
  if (!pem) {
    throw new Error("libpq_tls_ca_missing");
  }

  const directory = await mkdtemp(join(tmpdir(), "zooka-libpq-ca-"));
  try {
    await protectDirectory(directory);
    const certificate = join(directory, "root.crt");
    await writeFile(certificate, pem, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    return await work({ ...process.env, PGSSLROOTCERT: certificate });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
