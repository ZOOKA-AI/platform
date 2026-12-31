#!/usr/bin/env python3
"""Offline rehearsal of the actual self-hosted entry points in a disposable PG17.12 container."""

import gzip
import hashlib
import hmac
import io
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tarfile
import tempfile

SCRIPTS = Path(__file__).resolve().parents[2] / "deploy" / "scripts"
DB = "database.dump.enc"
FILES = "storage.tar.gz.enc"
MANIFEST = "manifest.json"
A = "11111111-1111-4111-8111-111111111111"
B = "22222222-2222-4222-8222-222222222222"


def run(*command, env=None, check=True, data=None):
    result = subprocess.run(command, env=env, input=data, capture_output=True, timeout=45)
    if check and result.returncode:
        raise AssertionError(f"{command[0]} failed: {result.stderr.decode()[:350]}")
    return result


def sql(database, query):
    return run("psql", "-XqAtw", "-v", "ON_ERROR_STOP=1", "-d", database,
               "-c", query).stdout.decode().strip()


def event(case, **info):
    print(json.dumps({"case": case, **info}, sort_keys=True), flush=True)


def encode(fields):
    return json.dumps(fields, sort_keys=True, separators=(",", ":")).encode()


def certify(pair, key, *, name=None, data=None, wrong_security=False):
    # A legitimate test producer can also emit a malformed archive. Exercise the
    # decoders after authentication, independently of the implementation under test.
    fields = json.loads((pair / MANIFEST).read_bytes())
    mac = fields.pop("hmac_sha256")
    master = hashlib.pbkdf2_hmac("sha256", key.encode(),
                                 b"zooka-pair-v2\0" + bytes.fromhex(fields["pair_id"]), 200_000)
    assert hmac.compare_digest(mac, hmac.digest(master, b"manifest\0" + encode(fields), "sha256").hex())
    if wrong_security:
        fields["security_sha256"] = "0" * 64
    else:
        header = {k: value for k, value in fields.items() if k not in (DB, FILES)}
        key_material = hmac.digest(master, b"snapshot\0" + encode(header), "sha256")
        password = hmac.digest(key_material, b"cipher\0" + name.encode(), "sha256").hex()
        payload = pair.parent / (pair.name + ".fixture")
        payload.write_bytes(data)
        run("openssl", "enc", "-e", "-aes-256-cbc", "-salt", "-pbkdf2", "-iter", "200000",
            "-md", "sha256", "-pass", "stdin", "-in", payload, "-out", pair / name,
            data=(password + "\n").encode())
        encrypted = (pair / name).read_bytes()
        fields[name] = {"bytes": len(encrypted), "sha256": hashlib.sha256(encrypted).hexdigest()}
    fields["hmac_sha256"] = hmac.digest(master, b"manifest\0" + encode(fields), "sha256").hex()
    (pair / MANIFEST).write_bytes(encode(fields) + b"\n")


def malformed_tar(kind):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w") as tar:
        root = tarfile.TarInfo(".")
        root.type = tarfile.DIRTYPE
        tar.addfile(root)
        name = {"parent": "./../outside", "absolute": "/tmp/escape"}.get(kind, "./asset")
        entry = tarfile.TarInfo(name)
        if kind in ("symlink", "hardlink"):
            entry.type = tarfile.SYMTYPE if kind == "symlink" else tarfile.LNKTYPE
            entry.linkname = "../outside"
        tar.addfile(entry)
        if kind == "duplicate":
            tar.addfile(entry)
    raw = stream.getvalue()
    if kind == "truncated":
        return gzip.compress(raw)[:-5]
    if kind == "trailer":
        raw += b"unexpected tail"
    return gzip.compress(raw)


def rehearse(base):
    storage = base / "source"
    (storage / "nested").mkdir(parents=True)
    content = bytes(range(256)) * 16 + b"\0"
    asset = storage / "nested" / "synthetic.bin"
    asset.write_bytes(content)
    sha = hashlib.sha256(content).hexdigest()
    assert sql("postgres", "SELECT current_setting('server_version_num'), "
               "inet_server_addr() IS NULL, current_setting('listen_addresses') = ''") == "170012|t|t"
    event("sandbox", pg=sql("postgres", "SHOW server_version"), socket_only=True, tmpfs=True)
    for db in ("source47", "trial47", "occupied47", "drift47"):
        run("createdb", db)
    sql("source47", f"""
        CREATE ROLE fixture_owner NOLOGIN NOSUPERUSER NOBYPASSRLS;
        CREATE ROLE fixture_reader NOLOGIN NOSUPERUSER NOBYPASSRLS;
        CREATE ROLE fixture_denied NOLOGIN NOSUPERUSER NOBYPASSRLS;
        CREATE TABLE assets (tenant uuid PRIMARY KEY, filename text, digest text);
        INSERT INTO assets VALUES ('{A}','nested/synthetic.bin','{sha}'), ('{B}','private','hidden');
        ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
        ALTER TABLE assets FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_read ON assets FOR SELECT TO fixture_reader
          USING (tenant::text = current_setting('app.tenant', true));
        ALTER TABLE assets OWNER TO fixture_owner;
        REVOKE ALL ON assets FROM PUBLIC;
        GRANT SELECT ON assets TO fixture_reader;
        GRANT SELECT(filename) ON assets TO fixture_denied;
    """)
    sql("occupied47", "CREATE SCHEMA occupied; CREATE TABLE occupied.keep (id int); "
                      "INSERT INTO occupied.keep VALUES (47)")
    sql("drift47", "GRANT CREATE ON SCHEMA public TO fixture_reader")
    key = secrets.token_hex(32)
    backups = base / "backups"
    dest = base / "destination"
    log = base / "postgres.log"

    def backup():
        existing = set(backups.iterdir()) if backups.exists() else set()
        options = dict(os.environ, DATABASE_URL="source47", BACKUP_ENCRYPTION_KEY=key,
                       BACKUP_DIR=str(backups), STORAGE_LOCAL_DIR=str(storage))
        run("bash", SCRIPTS / "backup.sh", env=options)
        [pair] = set(backups.iterdir()) - existing
        assert {p.name for p in pair.iterdir()} == {MANIFEST, DB, FILES}
        assert not (pair / DB).read_bytes().startswith(b"PGDMP")
        assert not (pair / FILES).read_bytes().startswith(b"\x1f\x8b")
        return pair

    first = backup()
    (storage / "other-generation").write_bytes(b"second snapshot")
    sql("source47", "INSERT INTO assets VALUES (gen_random_uuid(), 'other-generation', 'second')")
    second = backup()
    assert first != second
    event("backup", unique_pairs=2, ciphertexts_per_pair=2)

    def clone(label, missing=None):
        folder = base / label
        folder.mkdir()
        for path in first.iterdir():
            if path.name != missing:
                shutil.copyfile(path, folder / path.name)
        return folder

    def attempt(pair, database="trial47", secret=key, destination=dest, **extra):
        env = dict(os.environ, STORAGE_LOCAL_DIR=str(destination), **extra)
        if secret is not None:
            env["BACKUP_ENCRYPTION_KEY"] = secret
        start = log.stat().st_size
        result = run("bash", SCRIPTS / "restore.sh", pair, database, env=env, check=False)
        text = log.read_bytes()[start:].decode()
        assert key.encode() not in result.stderr + result.stdout
        return result, text

    def reject(case, pair, **options):
        result, records = attempt(pair, **options)
        assert result.returncode != 0 and b"refused:" in result.stderr, (case, result.stderr[:240])
        assert "database=trial47" not in records and "[trial47]" not in records, case
        assert not dest.exists() and not (base / "outside").exists()
        assert sql("trial47", "SELECT to_regclass('public.assets') IS NULL") == "t"
        event(case, target_connections=0, database_writes=0, storage_published=False,
              reason=result.stderr.decode().strip())

    for part in (DB, FILES, MANIFEST):
        name = "missing-" + part
        reject(name, clone(name, missing=part))
        changed = clone("tampered-" + part)
        raw = bytearray((changed / part).read_bytes())
        if part == MANIFEST:
            fields = json.loads(raw)
            fields["tables"] += 1
            raw = encode(fields) + b"\n"
        else:
            raw[len(raw) // 2] ^= 1
        (changed / part).write_bytes(raw)
        reject(changed.name, changed)
    reject("wrong-key", first, secret=secrets.token_hex(32))
    reject("missing-key", first, secret=None)
    for part in (DB, FILES, MANIFEST):
        mixed = clone("mixed-" + part)
        shutil.copyfile(second / part, mixed / part)
        reject(mixed.name, mixed)
    legacy = clone("legacy", missing=MANIFEST)
    (legacy / "database.dump").write_bytes(b"legacy")
    reject("legacy", legacy, ALLOW_UNENCRYPTED_RESTORE="1", FORCE="1")
    linked = clone("linked", missing=FILES)
    (linked / FILES).symlink_to(first / FILES)
    reject("linked-ciphertext", linked)
    for kind in ("parent", "absolute", "symlink", "hardlink", "duplicate", "truncated", "trailer"):
        bad = clone("signed-" + kind)
        certify(bad, key, name=FILES, data=malformed_tar(kind))
        reject(bad.name, bad)
    broken = clone("signed-invalid-database")
    certify(broken, key, name=DB, data=b"PGDMP-incomplete")
    reject(broken.name, broken)
    truncated = clone("signed-readable-toc-truncated-body")
    partial = run("pg_dump", "--format=custom", "--dbname=source47").stdout[:-32]
    assert b"TABLE DATA" in run("pg_restore", "--list", data=partial).stdout
    certify(truncated, key, name=DB, data=partial)
    reject(truncated.name, truncated)
    reissued = clone("signed-wrong-security-header")
    certify(reissued, key, wrong_security=True)
    reject(reissued.name, reissued)
    used = base / "nonempty"
    used.mkdir()
    (used / "keep").write_bytes(b"preserve")
    reject("nonempty-storage", first, destination=used, FORCE="1")
    assert (used / "keep").read_bytes() == b"preserve"
    result, records = attempt(first, "occupied47", FORCE="1")
    assert result.returncode and b"target database is not empty" in result.stderr, result.stderr
    assert "CREATE TABLE" not in records and not dest.exists()
    assert sql("occupied47", "SELECT id FROM occupied.keep") == "47"
    event("nonempty-database", refused=True, original_row=47, storage_published=False)

    result, records = attempt(first, "drift47")
    assert result.returncode and b"owner, ACL or RLS mismatch" in result.stderr, result.stderr
    assert "CREATE TABLE" in records and not dest.exists()
    assert sql("drift47", "SELECT to_regclass('public.assets') IS NULL") == "t"
    event("target-acl-drift", ddl_rolled_back=True, storage_published=False)

    result, records = attempt(first)
    assert result.returncode == 0 and b"restore complete" in result.stdout, result.stderr
    assert "database=trial47" in records and "CREATE TABLE" in records
    assert (dest / "nested/synthetic.bin").read_bytes() == content == asset.read_bytes()
    assert not (dest / "other-generation").exists()
    assert sql("trial47", "SELECT count(*) FROM assets") == "2"
    assert sql("trial47", f"SELECT filename,digest FROM assets WHERE tenant='{A}'") == "nested/synthetic.bin|" + sha
    grants = """SELECT relowner::regrole, relacl, relrowsecurity, relforcerowsecurity,
        has_table_privilege('fixture_reader','assets','SELECT'),
        has_table_privilege('fixture_reader','assets','UPDATE'),
        has_column_privilege('fixture_denied','assets','filename','SELECT'),
        has_column_privilege('fixture_denied','assets','digest','SELECT')
        FROM pg_class WHERE oid='assets'::regclass"""
    rights = sql("trial47", grants)
    assert rights == sql("source47", grants) and rights.endswith("|t|t|t|f|t|f")
    assert sql("trial47", "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'fixture_%' "
                          "AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls") == "3"
    denied = run("psql", "-XqAtw", "-v", "ON_ERROR_STOP=1", "-d", "trial47", "-c",
                 "SET ROLE fixture_denied; SELECT digest FROM assets", check=False)
    assert denied.returncode and b"permission denied" in denied.stderr
    assert sql("trial47", "SET ROLE fixture_reader; SELECT count(*) FROM assets") == "0"
    for actor in (A, B):
        assert sql("trial47", f"BEGIN; SET LOCAL ROLE fixture_reader; SET LOCAL app.tenant='{actor}'; "
                              "SELECT tenant FROM assets; ROLLBACK") == actor
    event("valid-pair", rows=2, file_bytes=len(content), file_sha256=sha, byte_identical=True,
          owner_acl_rls=rights, tenants_isolated=2, unscoped_rows=0, column_denied=True)
    event("complete", passed=True)


def main():
    if not __debug__:
        raise RuntimeError("assertions required")
    assert os.geteuid() != 0 and set(os.listdir("/sys/class/net")) == {"lo"}
    assert Path("/sys/fs/cgroup/memory.swap.max").read_text().strip() == "0"
    assert run("stat", "-f", "-c", "%T", "/tmp").stdout.strip() == b"tmpfs"
    assert Path("/.dockerenv").exists()
    os.umask(0o077)
    base = Path(tempfile.mkdtemp(prefix="pg47-", dir="/tmp"))
    for name in tuple(os.environ):
        if name.startswith("PG") or name in ("DATABASE_URL", "BACKUP_ENCRYPTION_KEY"):
            os.environ.pop(name)
    os.environ.update(PGHOST=str(base), PGDATA=str(base / "db"), PGUSER="postgres",
                      TMPDIR=str(base), LC_ALL="C")
    run("initdb", "-D", base / "db", "-U", "postgres", "--auth-host=reject",
        "--auth-local=trust", "--no-locale", "-E", "UTF8")
    with (base / "db/postgresql.conf").open("a") as settings:
        settings.write(f"""
listen_addresses = ''
unix_socket_directories = '{base}'
shared_buffers = '16MB'
max_connections = 12
log_connections = on
log_statement = 'all'
log_line_prefix = '[%d] '
""")
    run("pg_ctl", "start", "-w", "-l", base / "postgres.log")
    try:
        rehearse(base)
    finally:
        run("pg_ctl", "stop", "-m", "fast", "-w")


if __name__ == "__main__":
    main()
