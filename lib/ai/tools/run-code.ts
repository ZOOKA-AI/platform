import "server-only";
import variant from "@jitl/quickjs-singlefile-cjs-release-sync";
import { tool } from "ai";
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule, shouldInterruptAfterDeadline } from "quickjs-emscripten-core";
import { z } from "zod";

/**
 * Server-side code execution. JavaScript runs inside QuickJS compiled to WebAssembly: a separate
 * interpreter with its own heap, so the code has no access to Node, the network, the filesystem,
 * environment variables or secrets. Each call gets a fresh runtime with a memory cap, a stack cap
 * and a wall-clock deadline, and only what the code prints or returns comes back.
 */
export const RUN_CODE_LIMITS = {
  timeoutMs: 5_000,
  memoryBytes: 32 * 1024 * 1024,
  stackBytes: 1024 * 1024,
  maxOutputChars: 20_000,
  maxCodeChars: 20_000,
} as const;

let modulePromise: Promise<QuickJSWASMModule> | null = null;
function quickjs() {
  modulePromise ??= newQuickJSWASMModuleFromVariant(variant as never);
  return modulePromise;
}

export type RunCodeResult =
  | { ok: true; state: "EXECUTED"; result: string | null; logs: string[]; durationMs: number; truncated: boolean }
  | { ok: false; state: "FAILED" | "TIMEOUT" | "MEMORY_LIMIT"; error: string; logs: string[]; durationMs: number };

export async function runJavaScriptSandboxed(code: string): Promise<RunCodeResult> {
  const started = Date.now();
  const logs: string[] = [];
  let size = 0;
  let truncated = false;
  const push = (line: string) => {
    if (size >= RUN_CODE_LIMITS.maxOutputChars) {
      truncated = true;
      return;
    }
    const room = RUN_CODE_LIMITS.maxOutputChars - size;
    const text = line.length > room ? `${line.slice(0, room)}…` : line;
    size += text.length;
    logs.push(text);
  };

  const QuickJS = await quickjs();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(RUN_CODE_LIMITS.memoryBytes);
  runtime.setMaxStackSize(RUN_CODE_LIMITS.stackBytes);
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + RUN_CODE_LIMITS.timeoutMs));
  const vm = runtime.newContext();
  try {
    const consoleObj = vm.newObject();
    for (const level of ["log", "info", "warn", "error"] as const) {
      const fn = vm.newFunction(level, (...args) => {
        const parts = args.map((handle) => {
          const value = vm.dump(handle);
          return typeof value === "string" ? value : JSON.stringify(value);
        });
        push(level === "log" || level === "info" ? parts.join(" ") : `[${level}] ${parts.join(" ")}`);
      });
      vm.setProp(consoleObj, level, fn);
      fn.dispose();
    }
    vm.setProp(vm.global, "console", consoleObj);
    consoleObj.dispose();

    const evaluated = vm.evalCode(code, "user-code.js");
    if (evaluated.error) {
      const error = vm.dump(evaluated.error) as { name?: string; message?: string } | string;
      evaluated.error.dispose();
      const message = typeof error === "string" ? error : `${error?.name ?? "Error"}: ${error?.message ?? ""}`;
      const state = /interrupted/i.test(message) ? "TIMEOUT" : /out of memory/i.test(message) ? "MEMORY_LIMIT" : "FAILED";
      return {
        ok: false,
        state,
        error: state === "TIMEOUT" ? `Stopped after ${RUN_CODE_LIMITS.timeoutMs} ms (time limit).` : message.slice(0, 2000),
        logs,
        durationMs: Date.now() - started,
      };
    }
    const value = vm.dump(evaluated.value);
    evaluated.value.dispose();
    const result = value === undefined ? null : typeof value === "string" ? value : JSON.stringify(value);
    return {
      ok: true,
      state: "EXECUTED",
      result: result && result.length > 5000 ? `${result.slice(0, 5000)}…` : result,
      logs,
      durationMs: Date.now() - started,
      truncated,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      state: /memory/i.test(message) ? "MEMORY_LIMIT" : "FAILED",
      error: message.slice(0, 2000),
      logs,
      durationMs: Date.now() - started,
    };
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}

export const runCode = tool({
  description:
    "Run JavaScript on the server in an isolated QuickJS sandbox and return what it printed (console.log) and the value of the last expression. No network, filesystem, Node APIs, npm packages or secrets; 5 s time limit and 32 MB memory. Use it to compute, transform data, or verify code. Report the returned output exactly; if it returns FAILED or TIMEOUT, say so.",
  inputSchema: z.object({
    language: z.literal("javascript").default("javascript"),
    code: z.string().min(1).max(RUN_CODE_LIMITS.maxCodeChars),
  }),
  execute: async ({ code }) => runJavaScriptSandboxed(code),
});
