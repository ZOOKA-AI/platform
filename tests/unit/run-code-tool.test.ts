import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { runJavaScriptSandboxed, runCode } = await import("@/lib/ai/tools/run-code");

describe("runCode sandbox", () => {
  it("executes JavaScript and returns console output and the last value", async () => {
    const r = await runJavaScriptSandboxed("const xs=[1,2,3,4]; console.log('sum', xs.reduce((a,b)=>a+b,0)); xs.map(x=>x*x)");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state).toBe("EXECUTED");
    expect(r.logs).toEqual(["sum 10"]);
    expect(r.result).toBe("[1,4,9,16]");
  });

  it("reports syntax and runtime errors as FAILED", async () => {
    const r = await runJavaScriptSandboxed("throw new Error('boom')");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.state).toBe("FAILED");
    expect(r.error).toContain("boom");
  });

  it("stops an infinite loop at the time limit", async () => {
    const r = await runJavaScriptSandboxed("while(true){}");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.state).toBe("TIMEOUT");
    expect(r.durationMs).toBeLessThan(8000);
  }, 15000);

  it("stops runaway allocation at the memory limit", async () => {
    const r = await runJavaScriptSandboxed("const a=[]; while(true){ a.push('x'.repeat(1e6)); }");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(["MEMORY_LIMIT", "FAILED"]).toContain(r.state);
  }, 15000);

  it("has no Node, network, filesystem or environment access", async () => {
    const r = await runJavaScriptSandboxed("[typeof process, typeof require, typeof fetch, typeof globalThis.Deno, typeof XMLHttpRequest].join(',')");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.result).toBe("undefined,undefined,undefined,undefined,undefined");
  });

  it("isolates runs from each other", async () => {
    await runJavaScriptSandboxed("globalThis.leak = 42");
    const r = await runJavaScriptSandboxed("typeof leak");
    expect(r.ok && r.result).toBe("undefined");
  });

  it("is exposed as an AI SDK tool", () => {
    expect(typeof runCode.execute).toBe("function");
  });
});
