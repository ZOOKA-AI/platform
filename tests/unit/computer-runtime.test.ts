import { describe, expect, it } from "vitest";
import {
  type ArtifactStore,
  COMPUTER_LIMITS,
  computerEnabled,
  runInComputer,
  type SandboxFactory,
  validateRun,
} from "../../lib/computer/runtime";

const ORG = "11111111-1111-4111-8111-111111111111";

/**
 * A fake VM that behaves like the real commands this module sends: the program's output lands in
 * log files, `head -c N` returns at most N bytes, and an artifact is read from a bounded copy.
 */
function fakeSandbox(
  outFiles: Record<string, Buffer>,
  opts: {
    exitCode?: number;
    stdout?: string;
    throwOnRun?: Error;
    grow?: Record<string, Buffer>;
  } = {}
) {
  const calls: string[] = [];
  const created: Array<{ allowedDomains: string[]; timeoutMs: number }> = [];
  const fs = new Map<string, Buffer>();
  let stopped = 0;
  const factory: SandboxFactory = async (o) => {
    created.push({ allowedDomains: o.allowedDomains, timeoutMs: o.timeoutMs });
    return {
      writeFiles: async (files) => {
        calls.push(`write ${files.map((f) => f.path).join(",")}`);
      },
      run: async (cmd, args) => {
        calls.push(`run ${cmd} ${args.join(" ")}`);
        if (
          cmd === "sh" &&
          /^(python3|node|node --experimental-strip-types) main\.(py|mjs|mts) >/.test(
            args[1] ?? ""
          )
        ) {
          if (opts.throwOnRun) {
            throw opts.throwOnRun;
          }
          fs.set("/tmp/zooka-run/stdout", Buffer.from(opts.stdout ?? "ok"));
          fs.set("/tmp/zooka-run/stderr", Buffer.from(""));
          return { exitCode: opts.exitCode ?? 0, stdout: "", stderr: "" };
        }
        if (cmd === "head") {
          const limit = Number(args[1]);
          return {
            exitCode: 0,
            stdout: (fs.get(args[2]) ?? Buffer.alloc(0))
              .subarray(0, limit)
              .toString(),
            stderr: "",
          };
        }
        if (cmd === "find") {
          return {
            exitCode: 0,
            stdout: Object.entries(outFiles)
              .map(([name, body]) => `${body.byteLength}\t${name}`)
              .join("\n"),
            stderr: "",
          };
        }
        if (cmd === "sh" && (args[1] ?? "").startsWith("head -c ")) {
          const limit = Number((args[1] ?? "").split(" ")[2]);
          const name = (args[3] ?? "").replace("/vercel/sandbox/out/", "");
          const body = opts.grow?.[name] ?? outFiles[name] ?? Buffer.alloc(0);
          fs.set("/tmp/zooka-run/artifact", body.subarray(0, limit));
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      readFile: async (p) => fs.get(p) ?? null,
      stop: async () => {
        stopped++;
      },
    };
  };
  return { factory, calls, created, stopped: () => stopped };
}

const stored: string[] = [];
const store: ArtifactStore = async (pathname) => {
  stored.push(pathname);
  return { pathname };
};

describe("ZOOKA Computer runtime (C1)", () => {
  it("runs erasable TypeScript inside the metered VM with networking denied by default", async () => {
    const vm = fakeSandbox({});
    const result = await runInComputer(
      {
        organizationId: ORG,
        language: "typescript",
        code: "const n: number = 42; console.log(n)",
      },
      { createSandbox: vm.factory, store, enabled: true }
    );
    expect(result).toMatchObject({ ok: true, exitCode: 0 });
    expect(
      vm.calls.some((c) =>
        c.includes("node --experimental-strip-types main.mts >")
      )
    ).toBe(true);
    expect(vm.created[0].allowedDomains).toEqual([]);
    expect(vm.stopped()).toBe(1);
  });

  it("is off unless COMPUTER_ENABLED is exactly true, and costs nothing when off", async () => {
    expect(computerEnabled(undefined)).toBe(false);
    expect(computerEnabled("TRUE")).toBe(false);
    expect(computerEnabled("true")).toBe(true);
    const vm = fakeSandbox({});
    const result = await runInComputer(
      { organizationId: ORG, language: "python", code: "print(1)" },
      { createSandbox: vm.factory, store, enabled: false }
    );
    expect(result).toMatchObject({ ok: false, error: "computer_disabled" });
    expect(vm.created).toHaveLength(0);
  });

  it("a timeout while the VM is being created is a platform failure, not the user's timeout", async () => {
    const result = await runInComputer(
      { organizationId: ORG, language: "python", code: "print(1)" },
      {
        createSandbox: async () => {
          throw new Error("Sandbox creation timed out");
        },
        store,
        enabled: true,
      }
    );
    expect(result).toMatchObject({ ok: false, error: "runtime_unavailable" });
  });

  it("runs Python, collects files from out/, stores them under the workspace and stops the VM", async () => {
    const csv = Buffer.from("a,b\n1,2\n");
    const vm = fakeSandbox({ "result.csv": csv }, { stdout: "done" });
    const result = await runInComputer(
      {
        organizationId: ORG,
        language: "python",
        code: "open('out/result.csv','w').write('a,b')",
        files: [{ name: "data.txt", content: "x" }],
      },
      { createSandbox: vm.factory, store, enabled: true }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.stdout).toBe("done");
    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0]).toMatchObject({
      name: "result.csv",
      size: csv.byteLength,
      contentType: "text/csv",
    });
    expect(result.artifacts[0].pathname).toBe(
      `${ORG}/computer/${result.runId}/result.csv`
    );
    expect(result.artifacts[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(
      vm.calls.some((c) =>
        c.includes("python3 main.py > /tmp/zooka-run/stdout")
      )
    ).toBe(true);
    expect(vm.calls[0]).toContain("/vercel/sandbox/in/data.txt");
    expect(vm.created[0].allowedDomains).toEqual([]);
    expect(vm.stopped()).toBe(1);
  });

  it("runs Node with the .mjs entry", async () => {
    const vm = fakeSandbox({});
    const result = await runInComputer(
      { organizationId: ORG, language: "node", code: "console.log(1)" },
      { createSandbox: vm.factory, store, enabled: true }
    );
    expect(result.ok).toBe(true);
    expect(
      vm.calls.some((c) => c.includes("node main.mjs > /tmp/zooka-run/stdout"))
    ).toBe(true);
  });

  it("caps the number of returned files and skips empty ones", async () => {
    const many: Record<string, Buffer> = { "empty.txt": Buffer.alloc(0) };
    for (let i = 0; i < 12; i++) {
      many[`f${i}.txt`] = Buffer.from(`file ${i}`);
    }
    const vm = fakeSandbox(many);
    const result = await runInComputer(
      { organizationId: ORG, language: "python", code: "x" },
      { createSandbox: vm.factory, store, enabled: true }
    );
    if (!result.ok) {
      throw new Error("expected ok");
    }
    expect(result.artifacts).toHaveLength(COMPUTER_LIMITS.maxOutputFiles);
    expect(result.skipped).toContain("empty.txt");
  });

  it("stops the VM and reports a timeout honestly when the program hangs", async () => {
    const vm = fakeSandbox({}, { throwOnRun: new Error("Command timed out") });
    const result = await runInComputer(
      { organizationId: ORG, language: "python", code: "while True: pass" },
      { createSandbox: vm.factory, store, enabled: true }
    );
    expect(result).toMatchObject({ ok: false, error: "timeout" });
    expect(vm.stopped()).toBe(1);
  });

  it("rejects bad input before creating any VM", () => {
    expect(
      validateRun({ organizationId: ORG, language: "python", code: "  " })
    ).toBe("empty_code");
    expect(
      validateRun({ organizationId: ORG, language: "ruby" as never, code: "x" })
    ).toBe("unsupported_language");
    expect(
      validateRun({
        organizationId: ORG,
        language: "python",
        code: "x",
        files: [{ name: "../etc/passwd", content: "" }],
      })
    ).toBe("invalid_file_name");
    expect(
      validateRun({
        organizationId: ORG,
        language: "python",
        code: "x",
        allowedDomains: ["http://evil"],
      })
    ).toBe("invalid_domain");
    expect(
      validateRun({
        organizationId: ORG,
        language: "python",
        code: "x".repeat(COMPUTER_LIMITS.maxCodeBytes + 1),
      })
    ).toBe("code_too_large");
  });

  it("allows only listed domains when the caller asks for network", async () => {
    const vm = fakeSandbox({});
    await runInComputer(
      {
        organizationId: ORG,
        language: "python",
        code: "x",
        allowedDomains: ["pypi.org", "*.pythonhosted.org"],
      },
      { createSandbox: vm.factory, store, enabled: true }
    );
    expect(vm.created[0].allowedDomains).toEqual([
      "pypi.org",
      "*.pythonhosted.org",
    ]);
  });

  it("keeps a file name with a path separator inside the run folder", async () => {
    const vm = fakeSandbox({ "charts/a.png": Buffer.from("png") });
    const result = await runInComputer(
      { organizationId: ORG, language: "python", code: "x" },
      { createSandbox: vm.factory, store, enabled: true }
    );
    if (!result.ok) {
      throw new Error("expected ok");
    }
    expect(result.artifacts[0].pathname).toBe(
      `${ORG}/computer/${result.runId}/charts-a.png`
    );
  });

  it("returns only a bounded head of output, however much the program prints", async () => {
    const vm = fakeSandbox({}, { stdout: "x".repeat(5_000_000) });
    const result = await runInComputer(
      { organizationId: ORG, language: "python", code: "x" },
      { createSandbox: vm.factory, store, enabled: true }
    );
    if (!result.ok) {
      throw new Error("expected ok");
    }
    expect(result.stdout.length).toBeLessThan(
      COMPUTER_LIMITS.maxOutputTextChars + 50
    );
    expect(result.stdout.endsWith("[truncated]")).toBe(true);
  });

  it("skips a file that grew past the budget after it was listed, and never reads more than the budget", async () => {
    const vm = fakeSandbox(
      { "small.txt": Buffer.from("1") },
      {
        grow: {
          "small.txt": Buffer.alloc(COMPUTER_LIMITS.maxOutputBytes + 5, 1),
        },
      }
    );
    const result = await runInComputer(
      { organizationId: ORG, language: "python", code: "x" },
      { createSandbox: vm.factory, store, enabled: true }
    );
    if (!result.ok) {
      throw new Error("expected ok");
    }
    expect(result.artifacts).toHaveLength(0);
    expect(result.skipped).toContain("small.txt");
  });

  it("stops leftover program processes before collecting files", async () => {
    const vm = fakeSandbox({});
    await runInComputer(
      { organizationId: ORG, language: "python", code: "x" },
      { createSandbox: vm.factory, store, enabled: true }
    );
    expect(vm.calls.some((c) => c.includes("pkill -KILL"))).toBe(true);
  });

  it("reports a non-zero exit code", async () => {
    const vm = fakeSandbox({}, { exitCode: 1 });
    const result = await runInComputer(
      { organizationId: ORG, language: "python", code: "x" },
      { createSandbox: vm.factory, store, enabled: true }
    );
    expect(result).toMatchObject({ ok: true, exitCode: 1 });
  });
});

describe("review fixes around runCode", () => {
  it("a run that names a delivered file is held to Proof even though it is an EXECUTE tool", async () => {
    const { proofFor } = await import("../../lib/proof/evidence");
    expect(
      proofFor("EXECUTE", "SUCCESS", {
        success: true,
        evidencePath: `/api/files/${ORG}/computer/r/a.csv`,
      })
    ).toMatchObject({
      status: "PROVEN",
      kind: "file",
    });
    expect(
      proofFor("EXECUTE", "SUCCESS", { success: true, stdout: "42" })
    ).toEqual({ status: "NOT_REQUIRED" });
  });

  it("a program that exited with an error is a failed call", async () => {
    const { classifyToolOutput } = await import(
      "../../lib/ai/execution-status"
    );
    expect(
      classifyToolOutput({ success: false, exitCode: 1, stderr: "Traceback" })
        .status
    ).toBe("FAILED");
  });

  it("focused multi-connector turns keep code execution", async () => {
    const { focusToolNames } = await import("../../lib/ai/tools/focus");
    const all = [
      "runCode",
      "searchGmail",
      "listDriveFiles",
      "commitGitHubFile",
      "getWeather",
    ];
    const kept = focusToolNames(
      "merge my Gmail and Google Drive data with Python",
      all
    );
    if (kept) {
      expect(kept).toContain("runCode");
    }
  });
});
