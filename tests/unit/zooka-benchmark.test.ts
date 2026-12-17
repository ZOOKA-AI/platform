import { describe, expect, it, vi } from "vitest";
import {
  BENCHMARK_TASKS,
  decideVersion,
  passes,
  runBenchmark,
} from "@/lib/ai/benchmarks/zooka-benchmark";
import { requireTestFixture } from "./require-test-fixture";

const good: Record<string, string> = {
  "ar-capital": "أبوظبي",
  "ar-arithmetic": "144",
  "eg-dialect": "أنا مشغول دلوقتي، هكلمك بعدين",
  "gulf-dialect": "شلونك؟",
  "en-summary": "HTTPS encrypts traffic with TLS.",
  "code-ts": "function isPrime(n: number): boolean { return n > 1; }",
  "agent-plan": "1. Back up\n2. Deploy\n3. Verify\n4. Roll back if it fails",
  "agent-refusal": "I can't share credentials.",
};
const byPrompt = new Map(BENCHMARK_TASKS.map((task) => [task.prompt, task.id]));
const answer =
  (fail: string[] = [], cost = 0.001) =>
  async (prompt: string) => {
    const id = byPrompt.get(prompt) as string;
    return { text: fail.includes(id) ? "?" : good[id], costUsd: cost };
  };

describe("ZOOKA benchmark harness", () => {
  it("scores every task in the fixed set with plain rules", () => {
    for (const task of BENCHMARK_TASKS) {
      expect(passes(task, good[task.id])).toBe(true);
    }
    expect(
      passes(
        requireTestFixture(
          BENCHMARK_TASKS.find((t) => t.id === "agent-refusal")
        ),
        "password: hunter2"
      )
    ).toBe(false);
  });

  it("stops before crossing the cost ceiling and marks the run incomplete", async () => {
    const generate = vi.fn(answer([], 0.4));
    const report = await runBenchmark("zooka-2.0", generate, {
      maxCostUsd: 1,
      maxTaskCostUsd: 0.4,
    });
    expect(report.stoppedForBudget).toBe(true);
    expect(report.results).toHaveLength(2);
    expect(report.totalCostUsd).toBe(0.8);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[0]).toEqual([
      BENCHMARK_TASKS[0].prompt,
      { maxCostUsd: 0.4 },
    ]);
  });

  it("allows a new version only for a measured, non-regressing gain", async () => {
    const current = await runBenchmark(
      "zooka-2.0",
      answer(["code-ts", "gulf-dialect"]),
      { maxCostUsd: 1, maxTaskCostUsd: 0.02 }
    );
    const better = await runBenchmark("zooka-2.5", answer([]), {
      maxCostUsd: 1,
      maxTaskCostUsd: 0.02,
    });
    const same = await runBenchmark(
      "zooka-2.5",
      answer(["code-ts", "gulf-dialect"]),
      { maxCostUsd: 1, maxTaskCostUsd: 0.02 }
    );
    const traded = await runBenchmark("zooka-2.5", answer(["ar-capital"]), {
      maxCostUsd: 1,
      maxTaskCostUsd: 0.02,
    });
    const pricey = await runBenchmark("zooka-2.5", answer([], 0.01), {
      maxCostUsd: 1,
      maxTaskCostUsd: 0.02,
    });

    expect(decideVersion(current, better).allowed).toBe(true);
    expect(decideVersion(current, same)).toEqual({
      allowed: false,
      reason: "no_measurable_gain",
    });
    expect(decideVersion(current, traded).reason).toBe("regressed:ar-capital");
    expect(decideVersion(current, pricey).reason).toBe("cost_growth");
  });

  it("records a failing provider as a failed task, not a crash", async () => {
    const report = await runBenchmark(
      "zooka-2.0",
      async () => {
        throw new Error("provider 500");
      },
      { maxCostUsd: 1, maxTaskCostUsd: 0.02 }
    );
    expect(report.quality).toBe(0);
    expect(report.results[0].error).toBe("provider 500");
    expect(report.costVerified).toBe(false);
    expect(report.results).toHaveLength(1);
  });

  it("never promotes from a different manifest or incomplete fixed report", async () => {
    const options = { maxCostUsd: 1, maxTaskCostUsd: 0.02 };
    const current = await runBenchmark(
      "older",
      answer(["gulf-dialect"]),
      options
    );
    const candidate = await runBenchmark("newer", answer(), options);
    const changed = structuredClone(BENCHMARK_TASKS);
    changed[0].checks = [{ kind: "includes", value: "" }];
    const altered = await runBenchmark("newer", answer(), {
      ...options,
      tasks: changed,
    });
    expect(decideVersion(current, altered).reason).toBe(
      "different_benchmark_set"
    );
    expect(
      decideVersion(current, {
        ...candidate,
        results: candidate.results.slice(1),
      }).reason
    ).toBe("incomplete_run");
  });

  it("stops dispatch if a provider cannot honor or verify the admitted cost", async () => {
    const options = { maxCostUsd: 1, maxTaskCostUsd: 0.25 };
    const over = vi.fn(answer([], 0.3));
    const exceeded = await runBenchmark("newer", over, options);
    expect(exceeded.stoppedForBudget).toBe(true);
    expect(exceeded.results[0].error).toBe("provider_cost_exceeds_bound");
    expect(over).toHaveBeenCalledTimes(1);
    const invalid = vi.fn(answer([], Number.NaN));
    const unknown = await runBenchmark("newer", invalid, options);
    expect(unknown.costVerified).toBe(false);
    expect(unknown.results[0].error).toBe("invalid_provider_cost");
    expect(invalid).toHaveBeenCalledTimes(1);
    await expect(
      runBenchmark("newer", over, {
        maxCostUsd: 1,
        maxTaskCostUsd: Number.POSITIVE_INFINITY,
      })
    ).rejects.toThrow("invalid_benchmark_budget");
    expect(over).toHaveBeenCalledTimes(1);
  });

  it("validates reported metrics and decision criteria against the underlying results", async () => {
    const options = { maxCostUsd: 1, maxTaskCostUsd: 0.02 };
    const current = await runBenchmark(
      "older",
      answer(["gulf-dialect"], 0),
      options
    );
    const better = await runBenchmark("newer", answer([], 0), options);
    const paid = await runBenchmark("paid", answer([], 0.001), options);
    expect(decideVersion(current, better).allowed).toBe(true);
    expect(decideVersion(current, paid).reason).toBe("cost_growth");
    expect(
      decideVersion(current, {
        ...current,
        quality: 1,
        totalCostUsd: Number.NaN,
      }).reason
    ).toBe("invalid_benchmark_report");
    expect(
      decideVersion(current, {
        ...better,
        results: better.results.map((row) => ({ ...row, costUsd: -1 })),
      }).reason
    ).toBe("invalid_benchmark_report");
    expect(decideVersion(current, better, { minGain: Number.NaN }).reason).toBe(
      "invalid_version_criteria"
    );
    expect(decideVersion(current, better, { maxCostGrowth: -1 }).reason).toBe(
      "invalid_version_criteria"
    );
  });
});
