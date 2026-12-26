import { createHash, randomUUID } from "node:crypto";
import path from "node:path";

/**
 * ZOOKA Computer, step C1: run a short Python, Node or TypeScript program in an isolated micro-VM and hand
 * the files it writes back to the workspace, privately.
 *
 * Isolation comes from the runtime (Vercel Sandbox: one Firecracker micro-VM per run, its own
 * filesystem, no access to this deployment's environment or secrets). On top of that:
 * - no network unless the caller lists domains (deny-all by default), 1 vCPU, a hard time limit;
 * - the sandbox is never persistent (no snapshot is kept) and is always stopped in `finally`;
 * - only files the program writes under /vercel/sandbox/out are collected, capped in count and size;
 * - artifacts are stored under the caller's own workspace prefix, so /api/files serves them to
 *   that workspace only and ZOOKA Proof can check them;
 * - the switch is off unless COMPUTER_ENABLED is exactly "true" (usage-billed; owner decision).
 */

export type ComputerLanguage = "python" | "node" | "typescript";

export const COMPUTER_LIMITS = {
  maxCodeBytes: 64 * 1024,
  maxInputFiles: 10,
  maxInputBytes: 2 * 1024 * 1024,
  maxOutputFiles: 10,
  maxOutputBytes: 10 * 1024 * 1024,
  maxOutputTextChars: 8000,
  defaultTimeoutMs: 60_000,
  maxTimeoutMs: 120_000,
} as const;

const WORKDIR = "/vercel/sandbox";
const OUT_DIR = `${WORKDIR}/out`;
/** Outside out/, so logs and copies are never collected as artifacts. */
const LOG_DIR = "/tmp/zooka-run";

export function computerEnabled(value = process.env.COMPUTER_ENABLED): boolean {
  return value === "true";
}

/** The small part of a sandbox this module uses, so tests need no real VM. */
export interface SandboxSession {
  writeFiles(files: Array<{ path: string; content: Buffer }>): Promise<void>;
  run(
    cmd: string,
    args: string[],
    timeoutMs: number
  ): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  readFile(path: string): Promise<Buffer | null>;
  stop(): Promise<void>;
}

export type SandboxFactory = (options: {
  timeoutMs: number;
  allowedDomains: string[];
  tags: Record<string, string>;
}) => Promise<SandboxSession>;

export type ArtifactStore = (
  pathname: string,
  body: Buffer,
  contentType: string
) => Promise<{ pathname: string }>;

export interface ComputerRunInput {
  organizationId: string;
  language: ComputerLanguage;
  code: string;
  files?: Array<{ name: string; content: string }>;
  timeoutMs?: number;
  allowedDomains?: string[];
}

export interface ComputerArtifact {
  name: string;
  pathname: string;
  size: number;
  sha256: string;
  contentType: string;
}

export type ComputerRunResult =
  | {
      ok: true;
      runId: string;
      exitCode: number;
      stdout: string;
      stderr: string;
      artifacts: ComputerArtifact[];
      skipped: string[];
      durationMs: number;
    }
  | { ok: false; runId: string; error: string; durationMs: number };

const SAFE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,99}$/u;
const DOMAIN = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

const CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".csv": "text/csv",
  ".json": "application/json",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".html": "text/html",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".zip": "application/zip",
};

function clip(text: string): string {
  return text.length > COMPUTER_LIMITS.maxOutputTextChars
    ? `${text.slice(0, COMPUTER_LIMITS.maxOutputTextChars)}\n…[truncated]`
    : text;
}

/** Program and input files are validated before any VM is created, so bad input costs nothing. */
export function validateRun(input: ComputerRunInput): string | null {
  if (
    input.language !== "python" &&
    input.language !== "node" &&
    input.language !== "typescript"
  ) {
    return "unsupported_language";
  }
  if (!input.code.trim()) {
    return "empty_code";
  }
  if (Buffer.byteLength(input.code) > COMPUTER_LIMITS.maxCodeBytes) {
    return "code_too_large";
  }
  const files = input.files ?? [];
  if (files.length > COMPUTER_LIMITS.maxInputFiles) {
    return "too_many_input_files";
  }
  let bytes = 0;
  for (const file of files) {
    if (!SAFE_NAME.test(file.name) || file.name.includes("..")) {
      return "invalid_file_name";
    }
    bytes += Buffer.byteLength(file.content);
  }
  if (bytes > COMPUTER_LIMITS.maxInputBytes) {
    return "input_too_large";
  }
  for (const domain of input.allowedDomains ?? []) {
    if (!DOMAIN.test(domain)) {
      return "invalid_domain";
    }
  }
  return null;
}

export async function runInComputer(
  input: ComputerRunInput,
  deps: {
    createSandbox: SandboxFactory;
    store: ArtifactStore;
    now?: () => number;
    enabled?: boolean;
  }
): Promise<ComputerRunResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  const runId = randomUUID();
  if (!(deps.enabled ?? computerEnabled())) {
    return { ok: false, runId, error: "computer_disabled", durationMs: 0 };
  }
  const invalid = validateRun(input);
  if (invalid) {
    return { ok: false, runId, error: invalid, durationMs: 0 };
  }

  const timeoutMs = Math.min(
    Math.max(input.timeoutMs ?? COMPUTER_LIMITS.defaultTimeoutMs, 1000),
    COMPUTER_LIMITS.maxTimeoutMs
  );
  const program =
    input.language === "python"
      ? "main.py"
      : input.language === "typescript"
        ? "main.mts"
        : "main.mjs";
  let sandbox: SandboxSession | null = null;
  try {
    // The VM lives a little longer than the program, so a hung program is killed, not the VM first.
    sandbox = await deps.createSandbox({
      timeoutMs: timeoutMs + 30_000,
      allowedDomains: input.allowedDomains ?? [],
      tags: { app: "zooka-computer", run: runId },
    });
    await sandbox.writeFiles([
      {
        path: `${WORKDIR}/${program}`,
        content: Buffer.from(input.code, "utf8"),
      },
      ...(input.files ?? []).map((file) => ({
        path: `${WORKDIR}/in/${file.name}`,
        content: Buffer.from(file.content, "utf8"),
      })),
    ]);
    await sandbox.run("mkdir", ["-p", OUT_DIR, LOG_DIR], 10_000);
    // Output goes to files inside the VM and only a bounded head comes back, so a program that
    // prints without end cannot fill this server's memory.
    const interpreter =
      input.language === "python"
        ? "python3"
        : input.language === "typescript"
          ? "node --experimental-strip-types"
          : "node";
    const run = await sandbox.run(
      "sh",
      [
        "-c",
        `${interpreter} ${program} > ${LOG_DIR}/stdout 2> ${LOG_DIR}/stderr`,
      ],
      timeoutMs
    );
    const activeSandbox = sandbox;
    const head = (file: string) =>
      activeSandbox
        .run(
          "head",
          ["-c", String(COMPUTER_LIMITS.maxOutputTextChars + 1), file],
          10_000
        )
        .then((r) => r.stdout);
    const stdout = await head(`${LOG_DIR}/stdout`);
    const stderr = await head(`${LOG_DIR}/stderr`);
    // Anything still running (a background writer) is stopped before files are collected.
    await sandbox.run(
      "sh",
      ["-c", "pkill -KILL -u \"$(id -u)\" -f 'main\\.(py|mjs|mts)' || true"],
      10_000
    );

    // List what the program wrote under out/ (regular files only, no symlinks out of the folder).
    const listing = await sandbox.run(
      "find",
      [OUT_DIR, "-maxdepth", "2", "-type", "f", "-printf", "%s\\t%P\\n"],
      10_000
    );
    const artifacts: ComputerArtifact[] = [];
    const skipped: string[] = [];
    let total = 0;
    for (const line of listing.stdout.split("\n").filter(Boolean)) {
      const [sizeText, relative] = line.split("\t");
      const size = Number(sizeText);
      const name = relative?.split("/").join("-") ?? "";
      if (!relative || !SAFE_NAME.test(name)) {
        skipped.push(relative ?? line);
        continue;
      }
      if (
        artifacts.length >= COMPUTER_LIMITS.maxOutputFiles ||
        total + size > COMPUTER_LIMITS.maxOutputBytes
      ) {
        skipped.push(relative);
        continue;
      }
      // Copy at most the remaining budget + 1 byte, then read that copy: the bytes read are bounded
      // even if the file changed after it was listed.
      const remaining = COMPUTER_LIMITS.maxOutputBytes - total;
      const snapshot = `${LOG_DIR}/artifact`;
      await sandbox.run(
        "sh",
        [
          "-c",
          `head -c ${remaining + 1} "$1" > ${snapshot}`,
          "sh",
          `${OUT_DIR}/${relative}`,
        ],
        10_000
      );
      const body = await sandbox.readFile(snapshot);
      if (!body || body.byteLength === 0 || body.byteLength > remaining) {
        skipped.push(relative);
        continue;
      }
      total += body.byteLength;
      const contentType =
        CONTENT_TYPES[path.extname(name).toLowerCase()] ??
        "application/octet-stream";
      const stored = await deps.store(
        `${input.organizationId}/computer/${runId}/${name}`,
        body,
        contentType
      );
      artifacts.push({
        name,
        pathname: stored.pathname,
        size: body.byteLength,
        sha256: createHash("sha256").update(body).digest("hex"),
        contentType,
      });
    }

    return {
      ok: true,
      runId,
      exitCode: run.exitCode,
      stdout: clip(stdout),
      stderr: clip(stderr),
      artifacts,
      skipped,
      durationMs: now() - started,
    };
  } catch (error) {
    // A timeout while the VM is still being created is a provisioning failure of the platform,
    // not the user's program running out of time: it is reported (and billed) as unavailable.
    const message =
      sandbox &&
      error instanceof Error &&
      /timeout|timed out|SIGKILL/i.test(error.message)
        ? "timeout"
        : "runtime_unavailable";
    return { ok: false, runId, error: message, durationMs: now() - started };
  } finally {
    await sandbox?.stop().catch(() => undefined);
  }
}

/** The production sandbox: Vercel Sandbox, authenticated by the deployment's OIDC token. */
export function vercelSandboxFactory(): SandboxFactory {
  return async ({ timeoutMs, allowedDomains, tags }) => {
    const { Sandbox } = await import("@vercel/sandbox");
    const box = await Sandbox.create({
      image: "vercel/sandbox/universal",
      resources: { vcpus: 1 },
      timeout: timeoutMs,
      networkPolicy:
        allowedDomains.length > 0 ? { allow: allowedDomains } : "deny-all",
      persistent: false,
      tags,
    });
    return {
      writeFiles: (files) => box.writeFiles(files),
      run: async (cmd, args, ms) => {
        const finished = await box.runCommand({
          cmd,
          args,
          cwd: WORKDIR,
          timeoutMs: ms,
        });
        return {
          exitCode: finished.exitCode,
          stdout: await finished.stdout(),
          stderr: await finished.stderr(),
        };
      },
      readFile: (file) => box.readFileToBuffer({ path: file }),
      stop: async () => {
        await box.stop();
      },
    };
  };
}
