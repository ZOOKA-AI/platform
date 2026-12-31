import {
  deepStrictEqual,
  match,
  strictEqual,
  throws,
} from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { candidateSha, git } from "./settings-migrations-pg17/candidate.mjs";

const release = candidateSha("backup");
// Preserve the reviewed V6 ancestry boundary independently of archive identity.
const requiredAncestor = "6c7d1db41c1bd221987a6b689dce300ebb2dc8ed";
const E = process.env;
if (
  E.ZOOKA_BACKUP_DISPOSABLE !== "1" ||
  E.DOCKER_HOST ||
  E.DOCKER_CONTEXT ||
  E.DOCKER_TLS_VERIFY ||
  E.DOCKER_CERT_PATH
) {
  throw new Error("CI fixture guard");
}
const max = 16 * 1024 * 1024;
function command(bin, args, input) {
  const r = spawnSync(bin, args, {
    input,
    maxBuffer: max,
    timeout: 120_000,
    env: { PATH: E.PATH, HOME: E.HOME, LANG: "C.UTF-8" },
  });
  if (r.status !== 0 || r.error) {
    throw new Error(`${bin} command failed status=${r.status}`);
  }
  return r.stdout;
}
function docker(args, input) {
  return command("docker", ["--context", "default", ...args], input);
}
git("merge-base", "--is-ancestor", requiredAncestor, release);
strictEqual(
  docker([
    "context",
    "inspect",
    "default",
    "--format",
    "{{.Endpoints.docker.Host}}",
  ])
    .toString()
    .trim(),
  "unix:///var/run/docker.sock"
);
const run = randomUUID(),
  container = `zooka-backup-qa-${run}`,
  root = mkdtempSync(join(tmpdir(), "zooka-backup-qa-"));
const key = randomBytes(32),
  meta = {
    version: 2,
    source: "CI synthetic PG17",
    release,
    workflowRun: E.GITHUB_RUN_ID,
    run,
  };
const hash = (b) => createHash("sha256").update(b).digest("hex");
const aad = (purpose, m = meta) =>
  Buffer.from(
    JSON.stringify([
      m.version,
      m.source,
      m.release,
      m.workflowRun,
      m.run,
      purpose,
    ])
  );
function seal(data, purpose, m = meta) {
  const n = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key, n, { authTagLength: 16 });
  c.setAAD(aad(purpose, m));
  return Buffer.concat([n, c.update(data), c.final(), c.getAuthTag()]);
}
function open(b, purpose, k = key, m = meta) {
  if (!Buffer.isBuffer(b) || b.length < 28 || b.length > max) {
    throw new Error("invalid bounded fixture");
  }
  const d = createDecipheriv("aes-256-gcm", k, b.subarray(0, 12), {
    authTagLength: 16,
  });
  d.setAAD(aad(purpose, m));
  d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]);
}
const names = ["database", "storage"];
const fixtureKeys = ["alpha.txt", "beta.bin"];
const src = "source_fixture",
  tgt = "target_fixture";
function inside(args, input) {
  return docker(["exec", "-i", container, ...args], input);
}
function sql(db, s) {
  return inside([
    "psql",
    "-X",
    "-v",
    "ON_ERROR_STOP=1",
    "-At",
    "-U",
    "postgres",
    "-d",
    db,
    "-c",
    s,
  ])
    .toString()
    .trim();
}
function pack(data, m = meta) {
  const result = {},
    manifest = { ...m, artifacts: {} };
  for (const n of names) {
    const b = seal(data[n], n, m);
    result[n] = b;
    manifest.artifacts[n] = {
      encSHA: hash(b),
      encSize: b.length,
      rawSHA: hash(data[n]),
      rawSize: data[n].length,
    };
  }
  result.manifest = seal(Buffer.from(JSON.stringify(manifest)), "manifest", m);
  return result;
}
function preflight(set, k = key, m = meta) {
  strictEqual(Object.keys(set).sort().join(","), "database,manifest,storage");
  const manifest = JSON.parse(open(set.manifest, "manifest", k, m));
  for (const f of Object.keys(m)) {
    strictEqual(manifest[f], m[f]);
  }
  strictEqual(
    Object.keys(manifest.artifacts).sort().join(","),
    "database,storage"
  );
  const result = {};
  for (const n of names) {
    const b = set[n],
      a = manifest.artifacts[n];
    strictEqual(b.length, a.encSize);
    strictEqual(hash(b), a.encSHA);
    const raw = open(b, n, k, m);
    strictEqual(raw.length, a.rawSize);
    strictEqual(hash(raw), a.rawSHA);
    result[n] = raw;
  }
  const objects = JSON.parse(result.storage);
  deepStrictEqual(Object.keys(objects).sort(), fixtureKeys);
  const files = {};
  for (const n of fixtureKeys) {
    const entry = objects[n];
    const bytes = Buffer.from(entry.base64, "base64");
    strictEqual(bytes.toString("base64"), entry.base64);
    strictEqual(bytes.length, entry.size);
    strictEqual(hash(bytes), entry.sha);
    files[n] = bytes;
  }
  return { dump: result.database, files };
}
let targetOps = 0,
  restores = 0,
  started = false;
const evidence = [];
function passed(name, f) {
  f();
  evidence.push(name);
  console.log(`PASS ${name}`);
}
function restore(
  set,
  { k = key, m = meta, force = false, dest = join(root, "target-storage") } = {}
) {
  if (force) {
    throw new Error("FORCE forbidden");
  }
  const v = preflight(set, k, m);
  // Structural decode is offline; no destination named.
  inside(["pg_restore", "--list"], v.dump);
  inside(["pg_restore", "--exit-on-error", "--file=/dev/null"], v.dump);
  targetOps++;
  strictEqual(
    sql(
      tgt,
      "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'"
    ),
    "0"
  );
  deepStrictEqual(readdirSync(dest), []);
  restores++;
  inside(
    [
      "pg_restore",
      "--single-transaction",
      "--exit-on-error",
      "-U",
      "postgres",
      "-d",
      tgt,
    ],
    v.dump
  );
  for (const n of fixtureKeys) {
    writeFileSync(join(dest, n), v.files[n], { flag: "wx", mode: 0o600 });
  }
}
function reject(set, opts) {
  const a = targetOps,
    b = restores;
  throws(() => restore(set, opts));
  strictEqual(targetOps, a);
  strictEqual(restores, b);
}
try {
  docker([
    "run",
    "-d",
    "--name",
    container,
    "--network",
    "none",
    "--tmpfs",
    "/var/lib/postgresql/data:rw,nosuid,nodev",
    "-e",
    "POSTGRES_HOST_AUTH_METHOD=trust",
    "postgres@sha256:d37cf83f425854e3332fe14def56d7f1562ee512fe7b7888b9754e3b62d32a85",
  ]);
  started = true;
  for (let i = 0; i < 60; i++) {
    try {
      strictEqual(
        inside(["cat", "/proc/1/comm"]).toString().trim(),
        "postgres"
      );
      inside(["pg_isready", "-U", "postgres"]);
      inside([
        "psql",
        "-X",
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-Atc",
        "SELECT 1",
      ]);
      break;
    } catch {
      if (i === 59) {
        throw new Error("temporary PG not ready");
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  strictEqual(
    docker(["inspect", "--format", "{{.HostConfig.NetworkMode}}", container])
      .toString()
      .trim(),
    "none"
  );
  const pgVersion = sql("postgres", "SHOW server_version");
  match(pgVersion, /^17\./);
  inside(["createdb", "-U", "postgres", src]);
  inside(["createdb", "-U", "postgres", tgt]);
  sql(
    src,
    "CREATE TABLE public.fixture(id int PRIMARY KEY, tenant text NOT NULL); INSERT INTO public.fixture VALUES (1,'synthetic-a'),(2,'synthetic-b');"
  );
  const dump = inside(["pg_dump", "-Fc", "-U", "postgres", `--dbname=${src}`]);
  const sourceDir = join(root, "source-storage"),
    dest = join(root, "target-storage");
  mkdirSync(sourceDir, { mode: 0o700 });
  mkdirSync(dest, { mode: 0o700 });
  writeFileSync(join(sourceDir, "alpha.txt"), "synthetic text", {
    mode: 0o600,
  });
  writeFileSync(join(sourceDir, "beta.bin"), Buffer.from([0, 1, 2, 255]), {
    mode: 0o600,
  });
  const storage = {};
  for (const n of fixtureKeys) {
    const bytes = readFileSync(join(sourceDir, n));
    storage[n] = {
      base64: bytes.toString("base64"),
      size: bytes.length,
      sha: hash(bytes),
    };
  }
  const data = {
      database: dump,
      storage: Buffer.from(JSON.stringify(storage)),
    },
    valid = pack(data);
  passed("wrong key no target access", () =>
    reject(valid, { k: randomBytes(32) })
  );
  for (const n of ["manifest", ...names]) {
    passed(`tampered ${n} no target access`, () => {
      const b = Buffer.from(valid[n]);
      b[15] ^= 1;
      reject({ ...valid, [n]: b });
    });
    passed(`missing ${n} no target access`, () => {
      const copy = { ...valid };
      delete copy[n];
      reject(copy);
    });
    passed(`truncated ${n} no target access`, () =>
      reject({ ...valid, [n]: valid[n].subarray(0, -1) })
    );
  }
  passed("cross release no target access", () =>
    reject(pack(data, { ...meta, release: requiredAncestor }))
  );
  passed("authenticated invalid dump rejected before target access", () => {
    reject(pack({ ...data, database: Buffer.from("invalid PG archive") }));
  });
  passed(
    "authenticated storage checksum mismatch rejected before target access",
    () => {
      const objects = {
        ...storage,
        "alpha.txt": { ...storage["alpha.txt"], sha: storage["beta.bin"].sha },
      };
      reject(pack({ ...data, storage: Buffer.from(JSON.stringify(objects)) }));
    }
  );
  passed("cross run no target access", () =>
    reject(pack(data, { ...meta, run: randomUUID() }))
  );
  passed("extra artifact no target access", () =>
    reject({ ...valid, extra: Buffer.from("synthetic") })
  );
  passed("FORCE no target access", () => reject(valid, { force: true }));
  passed("nonempty storage target no writes", () => {
    writeFileSync(join(dest, "keep"), "keep");
    throws(() => restore(valid));
    strictEqual(restores, 0);
    strictEqual(readFileSync(join(dest, "keep"), "utf8"), "keep");
    rmSync(join(dest, "keep"));
  });
  passed("nonempty DB target no writes", () => {
    sql(
      tgt,
      "CREATE TABLE public.keep(id int);INSERT INTO public.keep VALUES (3)"
    );
    throws(() => restore(valid));
    strictEqual(restores, 0);
    strictEqual(sql(tgt, "SELECT id FROM public.keep"), "3");
    sql(tgt, "DROP TABLE public.keep");
  });
  const start = performance.now();
  passed(
    "valid encrypted separate archive pair actual PG17 and local objects",
    () => {
      restore(valid);
      const rows =
        "SELECT string_agg(id||':'||tenant,',' ORDER BY id) FROM public.fixture";
      strictEqual(sql(src, rows), "1:synthetic-a,2:synthetic-b");
      strictEqual(sql(tgt, rows), sql(src, rows));
      deepStrictEqual(readdirSync(dest).sort(), fixtureKeys);
      for (const n of fixtureKeys) {
        strictEqual(hash(readFileSync(join(dest, n))), storage[n].sha);
      }
    }
  );
  console.log(
    JSON.stringify({
      status: "PASS",
      run,
      githubRun: E.GITHUB_RUN_ID,
      release,
      pgVersion,
      syntheticEncryptedSha256: {
        database: hash(valid.database),
        storage: hash(valid.storage),
      },
      tests: evidence,
      passed: evidence.length,
      failed: 0,
      restores,
      restoreAndVerifyMs: Math.round(performance.now() - start),
      dbRows: 2,
      storageObjects: fixtureKeys.length,
      scope: meta.source,
      network: "none",
    })
  );
} finally {
  if (started) {
    docker(["rm", "-f", container]);
  }
  rmSync(root, { recursive: true, force: true });
}
