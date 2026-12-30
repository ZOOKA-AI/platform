"""Authenticated self-hosted backups. Plaintext work files belong in private TMPDIR."""

import contextlib
import datetime as dt
import gzip
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import zlib

DATABASE = "database.dump.enc"
STORAGE = "storage.tar.gz.enc"
FORMAT = "zooka-pair-v2"
CIPHER = "aes-256-cbc-pbkdf2-sha256-200000"
CHUNK = 1024 * 1024


class Refused(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Refused(reason)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode("ascii")


def derive(secret, pair_id):
    # Salt and purpose are independent of the OpenSSL encryptions. Never put keys in argv.
    salt = b"zooka-pair-v2\0" + bytes.fromhex(pair_id)
    return hashlib.pbkdf2_hmac("sha256", secret, salt, 200_000)


def sign(master, fields):
    return hmac.digest(master, b"manifest\0" + canonical(fields), "sha256").hex()


def content_key(master, fields):
    # A manifest reissued with different snapshot metadata cannot reuse either payload.
    header = {k: fields[k] for k in (
        "format", "cipher", "pair_id", "taken_at", "tables", "security_sha256"
    )}
    return hmac.digest(master, b"snapshot\0" + canonical(header), "sha256")


def crypt(master, name, source, output, *, decrypt=False):
    password = hmac.digest(master, b"cipher\0" + name.encode("ascii"), "sha256").hex()
    subprocess.run([
        "openssl", "enc", "-d" if decrypt else "-e", "-aes-256-cbc", "-salt",
        "-pbkdf2", "-iter", "200000", "-md", "sha256", "-pass", "stdin",
        "-in", source, "-out", output,
    ], input=password.encode("ascii") + b"\n", check=True, stderr=subprocess.DEVNULL)


def regular_file(path):
    # Open once. Reject links and special files before consuming any input.
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise Refused("non-regular backup member")
    return os.fdopen(fd, "rb")


def fingerprint(path, copy=None):
    digest = hashlib.sha256()
    size = 0
    with regular_file(path) as source:
        while block := source.read(CHUNK):
            digest.update(block)
            size += len(block)
            if copy is not None:
                copy.write(block)
    require(size > 0, "empty backup member")
    return {"sha256": digest.hexdigest(), "bytes": size}


def authenticate(src, secret):
    require(src.is_dir() and not src.is_symlink(), "invalid backup directory")
    with regular_file(src / "manifest.json") as stream:
        raw = stream.read(8193)
    require(0 < len(raw) <= 8192, "bad manifest size")
    fields = json.loads(raw)
    require(isinstance(fields, dict) and set(fields) == {
        "format", "cipher", "pair_id", "taken_at", "tables", "security_sha256",
        DATABASE, STORAGE, "hmac_sha256",
    }, "missing or legacy manifest fields")
    require(raw == canonical(fields) + b"\n", "non-canonical manifest")
    require(fields["format"] == FORMAT and fields["cipher"] == CIPHER, "unsupported backup format")
    require(re.fullmatch("[0-9a-f]{32}", fields["pair_id"]), "invalid pair id")
    master = derive(secret, fields["pair_id"])
    mac = fields.pop("hmac_sha256")
    require(hmac.compare_digest(sign(master, fields), mac), "manifest or key authentication failed")
    require(re.fullmatch("[0-9a-f]{64}", fields["security_sha256"]), "bad authorization fingerprint")
    require(type(fields["tables"]) is int and fields["tables"] > 0, "invalid table count")
    dt.datetime.strptime(fields["taken_at"], "%Y%m%dT%H%M%SZ")
    return fields, master


def verify_pair(src, secret, work, *, restore):
    fields, master = authenticate(src, secret)
    # Authenticate both ciphertexts before decrypting either. Use only our private copies.
    for name in (DATABASE, STORAGE):
        with (work / name).open("xb") as copy:
            actual = fingerprint(src / name, copy)
        require(actual == fields[name], "ciphertext mismatch: " + name)
    dump = work / "database.dump"
    key = content_key(master, fields)
    crypt(key, DATABASE, work / DATABASE, dump, decrypt=True)
    crypt(key, STORAGE, work / STORAGE, work / "storage.tar.gz", decrypt=True)
    require(table_count(dump) == fields["tables"], "dump table count mismatch")
    # List mode alone never reads all the compressed data blocks.
    output = work / "restore.sql" if restore else os.devnull
    subprocess.run(["pg_restore", "--format=custom", "--exit-on-error", "--file", output, dump],
                   check=True, stderr=subprocess.DEVNULL)
    unpack_storage(work / "storage.tar.gz")
    return fields


def table_count(dump):
    listing = subprocess.check_output(["pg_restore", "--format=custom", "--list", dump],
                                      stderr=subprocess.DEVNULL)
    count = len(re.findall(rb"(?m)^\d+; \d+ \d+ TABLE DATA ", listing))
    require(count > 0, "dump has no table data entries")
    return count


def unpack_storage(archive, destination=None):
    """Only regular files and directories below a single tar -C storage . root."""
    seen = set()
    directories = []
    preserve = os.environ.get("RESTORE_PRESERVE_OWNERSHIP") == "1"

    def permissions(path, entry):
        if preserve:
            os.chown(path, entry.uid, entry.gid)
        os.chmod(path, entry.mode & 0o777)

    with gzip.open(archive, "rb") as data, tarfile.open(fileobj=data, mode="r:") as tar:
        for entry in tar:
            require(entry.type in (tarfile.DIRTYPE, tarfile.REGTYPE, tarfile.AREGTYPE)
                    and not entry.issparse() and not entry.linkname, "unsupported tar member")
            if entry.name == ".":
                require(not seen and entry.isdir(), "invalid tar root")
                relative = "."
            else:
                relative = entry.name.removeprefix("./")
                require("." in seen and "\\" not in relative and ":" not in relative
                        and all(part not in ("", ".", "..") for part in relative.split("/"))
                        and not any(ord(ch) < 32 for ch in relative), "unsafe tar path")
            require(relative not in seen, "duplicate tar member")
            seen.add(relative)
            path = destination / relative if destination is not None else None
            if entry.isdir():
                require(entry.size == 0, "directory with payload")
                if path is not None:
                    path.mkdir(mode=0o700, parents=True, exist_ok=True)
                    directories.append((path, entry))
                continue
            with tar.extractfile(entry) as stream:
                if path is None:
                    while stream.read(CHUNK):
                        pass
                else:
                    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                    with path.open("xb") as output:
                        shutil.copyfileobj(stream, output, CHUNK)
                    require(path.stat().st_size == entry.size, "short tar member")
                    permissions(path, entry)
        require("." in seen, "missing tar root")
        # tarfile stops at the first end marker. Read through the gzip CRC and reject
        # missing end blocks, concatenated archives and nonzero trailing data.
        data.seek(tar.offset)
        padding = 0
        while block := data.read(CHUNK):
            require(not block.strip(b"\0"), "unexpected tar trailer")
            padding += len(block)
        require(padding >= 1024 and padding % 512 == 0, "incomplete tar trailer")
    for path, entry in reversed(directories):
        permissions(path, entry)


# Compare identities by name, not cluster-specific OIDs. Sort ACL entries and policy
# roles so a change in grant ordering does not change the authorization fingerprint.
SECURITY = """
WITH namespaces AS (
  SELECT * FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'
), objects(kind, schema_name, object_name, owner_name, acl, details) AS (
  SELECT 'schema', nspname, '', pg_get_userbyid(nspowner), nspacl, NULL::jsonb FROM namespaces
  UNION ALL
  SELECT 'relation', nspname, relname, pg_get_userbyid(relowner), relacl,
         jsonb_build_array(relkind, relrowsecurity, relforcerowsecurity)
    FROM pg_class JOIN namespaces ON relnamespace = namespaces.oid
   WHERE relkind IN ('r','p','v','m','f','S','c')
  UNION ALL
  SELECT 'type', nspname, typname, pg_get_userbyid(typowner), typacl, NULL
    FROM pg_type JOIN namespaces ON typnamespace = namespaces.oid
   WHERE typrelid = 0 AND typtype IN ('b','d','e','r','m')
  UNION ALL
  SELECT 'column', nspname, relname, NULL, attacl, to_jsonb(attname)
    FROM pg_attribute JOIN pg_class ON attrelid = pg_class.oid
    JOIN namespaces ON relnamespace = namespaces.oid
   WHERE attnum > 0 AND NOT attisdropped AND attacl IS NOT NULL
  UNION ALL
  SELECT 'routine', nspname, p.oid::regprocedure::text, pg_get_userbyid(proowner), proacl, NULL
    FROM pg_proc p JOIN namespaces ON pronamespace = namespaces.oid
  UNION ALL
  SELECT 'default', coalesce(nspname, ''), defaclobjtype::text, pg_get_userbyid(defaclrole),
         defaclacl, NULL
    FROM pg_default_acl LEFT JOIN namespaces ON defaclnamespace = namespaces.oid
  UNION ALL
  SELECT 'policy', schemaname, tablename, NULL, NULL,
         jsonb_build_array(policyname, permissive, cmd, qual, with_check,
           ARRAY(SELECT role_name FROM unnest(roles) role_name ORDER BY role_name COLLATE "C"))
    FROM pg_policies JOIN namespaces ON schemaname = nspname
), records AS (
  SELECT jsonb_build_array(kind, schema_name, object_name, owner_name, details, acl IS NULL,
      ARRAY(SELECT grant_item::text FROM unnest(acl) grant_item
            ORDER BY grant_item::text COLLATE "C"))::text AS line FROM objects
)
SELECT encode(sha256(convert_to(string_agg(line, E'\\n' ORDER BY line COLLATE "C"), 'UTF8')), 'hex')
FROM records;
"""

EMPTY = """
SELECT NOT EXISTS (
  SELECT FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('public','information_schema')
  UNION ALL SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace
  UNION ALL SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  UNION ALL SELECT FROM pg_type WHERE typnamespace = 'public'::regnamespace
  UNION ALL SELECT FROM pg_extension WHERE extname <> 'plpgsql'
  UNION ALL SELECT FROM pg_default_acl
  UNION ALL SELECT FROM pg_event_trigger
  UNION ALL SELECT FROM pg_largeobject_metadata
  UNION ALL SELECT FROM pg_publication
);
"""


@contextlib.contextmanager
def transaction(database, work, begin):
    # Keep the same session for snapshot export, or for restore + ACL/RLS verification.
    # A closed pipe before COMMIT rolls back DDL and rows together.
    with subprocess.Popen(["psql", "-X", "-qAtw", "--set=ON_ERROR_STOP=1", "--dbname", database],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          text=True, encoding="utf-8", cwd=work) as proc:
        def query(statement):
            marker = secrets.token_hex(16)
            proc.stdin.write(statement + "\n\\echo " + marker + "\n")
            proc.stdin.flush()
            last = ""
            for line in proc.stdout:
                if line.rstrip("\n") == marker:
                    return last
                last = line.rstrip("\n")
            raise Refused("PostgreSQL rejected the transaction or lost its connection")

        query(begin + "; SET LOCAL search_path = pg_catalog;")
        yield query
        try:
            query("COMMIT;")
        except (Refused, OSError) as error:
            raise Refused("commit unconfirmed; keep the target isolated for reconciliation") from error


def capture_storage(directory, archive):
    command = ["tar", "-czf", "-", "-C", directory, "."]
    if shutil.which("docker"):
        services = subprocess.run(["docker", "compose", "ps", "--status", "running", "--services"],
                                  capture_output=True)
        if services.returncode == 0 and b"web" in services.stdout.splitlines():
            command = ["docker", "compose", "exec", "-T", "web", *command]
    with archive.open("xb") as output:
        subprocess.run(command, stdout=output, stderr=subprocess.DEVNULL, check=True)


def backup(database, storage, work, secret):
    root = Path(os.environ.get("BACKUP_DIR", "./backups")).resolve()
    require(not root.is_relative_to(storage.resolve()), "backup path overlaps storage")
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    pair_id = secrets.token_hex(16)
    master = derive(secret, pair_id)
    dump = work / "source.dump"
    with transaction(database, work, "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY") as query:
        snapshot = query("SELECT pg_export_snapshot();")
        fields = {"format": FORMAT, "pair_id": pair_id, "taken_at": stamp, "cipher": CIPHER,
                  "security_sha256": query(SECURITY)}
        subprocess.run(["pg_dump", "--no-password", "--format=custom", "--snapshot", snapshot,
                        "--dbname", database, "--file", dump], check=True, stderr=subprocess.DEVNULL)
        capture_storage(storage, work / "source.tar.gz")
    fields["tables"] = table_count(dump)
    key = content_key(master, fields)
    with tempfile.TemporaryDirectory(dir=root, prefix=".building-") as pending:
        pair = Path(pending) / "pair"
        pair.mkdir()
        for name, source in [(DATABASE, dump), (STORAGE, work / "source.tar.gz")]:
            crypt(key, name, source, pair / name)
            fields[name] = fingerprint(pair / name)
        fields["hmac_sha256"] = sign(master, fields)
        (pair / "manifest.json").write_bytes(canonical(fields) + b"\n")
        verify_pair(pair, secret, work, restore=False)
        published = root / (stamp + "-" + pair_id)
        pair.rename(published)
    print(f"done: {published} ({fields['tables']} tables, authenticated pair)")


def check_destination(path):
    require(not path.is_symlink() and
            (not path.exists() or (path.is_dir() and not any(path.iterdir()))),
            "target storage is not empty or is unsafe")


def restore(src, target, storage, work, secret):
    fields = verify_pair(src, secret, work, restore=True)
    check_destination(storage)
    require(storage.parent.is_dir(), "storage parent must exist on the destination filesystem")
    # Stage under a private sibling so publication is a single same-filesystem rename.
    with tempfile.TemporaryDirectory(dir=storage.parent, prefix=".restore-") as pending:
        staged = Path(pending) / "files"
        unpack_storage(work / "storage.tar.gz", staged)
        with transaction(target, work, "BEGIN") as query:
            require(query("SELECT pg_try_advisory_xact_lock(47470002);") == "t", "restore already active")
            require(query(EMPTY) == "t", "target database is not empty")
            query("\\i restore.sql")
            query("SET CONSTRAINTS ALL IMMEDIATE;")
            actual = query("SET LOCAL search_path = pg_catalog;\n" + SECURITY)
            require(hmac.compare_digest(actual, fields["security_sha256"]),
                    "owner, ACL or RLS mismatch; rolling back")
            check_destination(storage)
            staged.rename(storage)
    print(f"restore complete: authenticated pair {fields['pair_id']}, verified owners, ACL and RLS")


def main(args):
    os.umask(0o077)
    secret = os.environ.pop("BACKUP_ENCRYPTION_KEY", "").encode()
    require(secret, "missing BACKUP_ENCRYPTION_KEY")
    database = os.environ.pop("DATABASE_URL", "")
    storage = Path(os.environ.get("STORAGE_LOCAL_DIR", "/data/storage")).absolute()
    scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
    require(not scratch.is_relative_to(storage.resolve()), "scratch overlaps storage")
    with tempfile.TemporaryDirectory(dir=scratch, prefix="zooka-pair-") as work:
        if args == ["backup"]:
            require(database, "missing DATABASE_URL")
            backup(database, storage, Path(work), secret)
        else:
            require(len(args) in (2, 3) and args[0] == "restore", "invalid restore arguments")
            target = args[2] if len(args) == 3 else database
            require(target, "missing restore target")
            restore(Path(args[1]), target, storage, Path(work), secret)


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Refused as error:
        sys.exit("refused: " + str(error))
    except (OSError, EOFError, ValueError, TypeError, tarfile.TarError,
            zlib.error, subprocess.SubprocessError) as error:
        # Child process arguments may contain connection strings.
        sys.exit("refused: " + type(error).__name__)
