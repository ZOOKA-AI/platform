import { describe, expect, it } from "vitest";
import {
  compareDocumentRuns,
  type DocumentRun,
} from "@/lib/ai/benchmarks/document-runs";

// Synthetic data only. No real model was run or charged.
function fixture(runId: string) {
  const documentId = `${runId}-draft`;
  return {
    runId,
    revision: "f".repeat(40),
    taskHash: "e".repeat(64),
    requested: "synthetic/first",
    served: "synthetic/first",
    fallbackAllowed: false,
    latencyMs: 120,
    chatUsage: { inputTokens: 20, outputTokens: 10 },
    writerUsage: { inputTokens: 10, outputTokens: 8 },
    debits: [{ id: `${runId}-debit`, units: 1 }],
    result: {
      sources: [
        { executionId: `${runId}-a`, order: 1, sourceHash: "a".repeat(64) },
        { executionId: `${runId}-b`, order: 2, sourceHash: "b".repeat(64) },
      ],
      created: {
        executionId: `${runId}-c`,
        order: 3,
        documentId,
        private: true,
        persisted: true,
        revisionHash: "c".repeat(64),
      },
      edited: {
        executionId: `${runId}-d`,
        approvalOrder: 4,
        order: 5,
        documentId,
        approved: true,
        approvalId: `${runId}-consent`,
        persisted: true,
        revisionHash: "d".repeat(64),
      },
      read: {
        executionId: `${runId}-r`,
        order: 6,
        documentId,
        revisionHash: "d".repeat(64),
      },
      documentsAfterReload: 1,
      notificationCount: 1,
    },
  } satisfies DocumentRun;
}

describe("two-source document benchmark", () => {
  it("counts failures, separates fallback, measures latency, and discloses missing consumption", () => {
    const a = fixture("a");
    const report = compareDocumentRuns([
      a,
      {
        ...fixture("b"),
        latencyMs: 200,
        writerUsage: null,
        result: null,
        debits: [],
      },
      { ...fixture("c"), served: "synthetic/second", fallbackAllowed: true },
    ]);
    expect(report.byRoute[0]).toMatchObject({
      runs: 2,
      passed: 1,
      successRate: 0.5,
      medianLatencyMs: 160,
      p95LatencyMs: 200,
      chatTokens: 60,
      writerTokens: null,
      debitedUnits: 1,
    });
    expect(report.byRoute[1]).toMatchObject({
      served: "synthetic/second",
      passed: 1,
      writerTokens: 18,
    });
    expect(report.bySelection[0]).toMatchObject({
      attempts: 3,
      directSuccessRate: 1 / 3,
    });
    expect(JSON.stringify(report)).not.toContain("consent");
  });
  it("distinguishes a verified edit from an incomplete mobile journey", () => {
    const a = fixture("a");
    a.result.notificationCount = 2;
    expect(compareDocumentRuns([a]).byRoute[0]).toMatchObject({
      passed: 1,
      singleDocumentAndNotificationAfterReload: 0,
    });
  });
  it("refuses missing evidence, accidental payloads and multiple charges", () => {
    const a = fixture("a");
    for (const invalid of [
      { ...a, chatUsage: undefined },
      { ...a, body: "secret" },
      { ...a, debits: [...a.debits, { id: "another", units: 1 }] },
      {
        ...a,
        result: {
          ...a.result,
          edited: { ...a.result.edited, approved: false },
        },
      },
      { ...a, result: { ...a.result, sources: [] } },
    ]) {
      expect(() => compareDocumentRuns([invalid])).toThrow(
        "invalid_document_receipts"
      );
    }
  });
  it("binds reports to identical task, sources and revision", () => {
    const a = fixture("a");
    const b = fixture("b");
    for (const invalid of [
      { ...b, taskHash: "3".repeat(64) },
      { ...b, revision: "4".repeat(40) },
    ]) {
      expect(() => compareDocumentRuns([a, invalid])).toThrow(
        "different_benchmark_input"
      );
    }
    b.result.sources[0].sourceHash = "3".repeat(64);
    expect(() => compareDocumentRuns([a, b])).toThrow("different_sources");
    b.result.sources[0].sourceHash = b.result.sources[1].sourceHash;
    expect(() => compareDocumentRuns([b])).toThrow("different_sources");
  });
  it("rejects a late approval or early read even if the final hashes match", () => {
    const row = fixture("x");
    row.result.edited.approvalOrder = 6;
    expect(() => compareDocumentRuns([row])).toThrow(
      "unverified_document_cycle"
    );
    row.result.edited.approvalOrder = 4;
    row.result.read.order = 3;
    expect(() => compareDocumentRuns([row])).toThrow(
      "unverified_document_cycle"
    );
  });
  it("rejects replays and an unapproved fallback", () => {
    const a = fixture("a");
    const b = fixture("b");
    expect(() => compareDocumentRuns([a, { ...b, debits: a.debits }])).toThrow(
      "duplicate_evidence"
    );
    expect(() => compareDocumentRuns([a, a])).toThrow("duplicate_evidence");
    expect(() =>
      compareDocumentRuns([{ ...a, served: "synthetic/other" }])
    ).toThrow("unauthorized_fallback");
    b.result.read.executionId = a.result.read.executionId;
    expect(() => compareDocumentRuns([a, b])).toThrow("duplicate_evidence");
  });
  it("requires one document and verified readback of the modified revision", () => {
    const a = fixture("a");
    for (const changed of [
      { documentId: "another" },
      { revisionHash: a.result.created.revisionHash },
    ]) {
      expect(() =>
        compareDocumentRuns([
          {
            ...a,
            result: { ...a.result, read: { ...a.result.read, ...changed } },
          },
        ])
      ).toThrow("unverified_document_cycle");
    }
  });
});
