import { z } from "zod";

// Only non-identifying labels and digests may be supplied. This benchmark
// compares existing evidence and never invokes a provider, tool or payment API.
const key = z.string().regex(/^[a-zA-Z0-9_.:-]{1,96}$/);
const modelId = z
  .string()
  .regex(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.:-]+$/)
  .max(96);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const amount = z.number().int().nonnegative().max(1_000_000_000);
const usage = z.strictObject({ inputTokens: amount, outputTokens: amount });
// Order is the monotonic position in the trace, including the human decision.
const source = z.strictObject({
  executionId: key,
  sourceHash: digest,
  order: amount,
});
const write = z.strictObject({
  executionId: key,
  order: amount,
  documentId: key,
  revisionHash: digest,
  persisted: z.literal(true),
});

// The normal run report lacks document content, settlement and notification
// evidence. Join those observations privately using pseudonymous IDs. Never
// export the source text, document body, endpoint, account or approval token.
const result = z.strictObject({
  sources: z.tuple([source, source]),
  created: write.extend({ private: z.literal(true) }),
  edited: write.extend({
    approved: z.literal(true),
    approvalId: key,
    approvalOrder: amount,
  }),
  read: z.strictObject({
    executionId: key,
    order: amount,
    documentId: key,
    revisionHash: digest,
  }),
  documentsAfterReload: amount,
  notificationCount: amount,
});
const run = z.strictObject({
  runId: key,
  revision: z.string().regex(/^[a-f0-9]{40}$/),
  // SHA-256 of the fixed test request and source snapshot manifest.
  taskHash: digest,
  requested: modelId,
  served: modelId.nullable(),
  fallbackAllowed: z.boolean(),
  // Exclude time spent waiting for a human to approve the edit.
  latencyMs: amount,
  // Isolate outer model usage from nested document generation. Explicit
  // null means unknown, never zero. A missing field is a malformed receipt.
  chatUsage: usage.nullable(),
  writerUsage: usage.nullable(),
  debits: z.array(z.strictObject({ id: key, units: amount.positive() })).max(1),
  // A failed attempt belongs in the denominator, even if no tool ran.
  result: result.nullable(),
});
export type DocumentRun = z.infer<typeof run>;

function claim(ids: Set<string>, id: string) {
  if (ids.has(id)) {
    throw new Error("duplicate_evidence");
  }
  ids.add(id);
}

function totalTokens(rows: DocumentRun[], field: "chatUsage" | "writerUsage") {
  let total = 0;
  for (const row of rows) {
    const meter = row[field];
    if (!meter) {
      return null;
    }
    total += meter.inputTokens + meter.outputTokens;
  }
  return total;
}

function summarize(rows: DocumentRun[]) {
  const times = rows.map((row) => row.latencyMs).sort((a, b) => a - b);
  const passed = rows.filter((row) => row.result !== null).length;
  const recovered = rows.filter(
    ({ result: r }) =>
      r?.documentsAfterReload === 1 && r.notificationCount === 1
  ).length;
  const mid = Math.floor(times.length / 2);
  return {
    runs: rows.length,
    passed,
    successRate: passed / rows.length,
    singleDocumentAndNotificationAfterReload: recovered,
    medianLatencyMs:
      times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2,
    p95LatencyMs: times[Math.ceil(times.length * 0.95) - 1],
    chatTokens: totalTokens(rows, "chatUsage"),
    writerTokens: totalTokens(rows, "writerUsage"),
    debitedUnits: rows.reduce(
      (sum, row) => sum + (row.debits[0]?.units ?? 0),
      0
    ),
  };
}

export function compareDocumentRuns(input: unknown) {
  const parsed = z.array(run).min(1).max(10_000).safeParse(input);
  if (!parsed.success) {
    throw new Error("invalid_document_receipts");
  }
  const rows = parsed.data;
  const ids = new Set<string>();
  const groups = new Map<string, DocumentRun[]>();
  const selections = new Map<string, { attempts: number; direct: number }>();
  let sourcePair: string | undefined;
  for (const row of rows) {
    if (
      row.revision !== rows[0].revision ||
      row.taskHash !== rows[0].taskHash
    ) {
      throw new Error("different_benchmark_input");
    }
    claim(ids, row.runId);
    for (const debit of row.debits) {
      claim(ids, debit.id);
    }
    if (row.served && row.served !== row.requested && !row.fallbackAllowed) {
      throw new Error("unauthorized_fallback");
    }
    const r = row.result;
    if (r) {
      if (
        !row.served ||
        r.sources.some((s) => s.order >= r.created.order) ||
        r.created.order >= r.edited.approvalOrder ||
        r.edited.approvalOrder >= r.edited.order ||
        r.edited.order >= r.read.order ||
        r.created.documentId !== r.edited.documentId ||
        r.created.documentId !== r.read.documentId ||
        r.created.revisionHash === r.edited.revisionHash ||
        r.edited.revisionHash !== r.read.revisionHash
      ) {
        throw new Error("unverified_document_cycle");
      }
      const pair = r.sources.map((s) => s.sourceHash).sort();
      const joined = pair.join("/");
      if (pair[0] === pair[1] || (sourcePair && sourcePair !== joined)) {
        throw new Error("different_sources");
      }
      sourcePair = joined;
      claim(ids, r.created.documentId);
      claim(ids, r.edited.approvalId);
      for (const receipt of [...r.sources, r.created, r.edited, r.read]) {
        claim(ids, receipt.executionId);
      }
    }
    // A successful fallback must not inflate the selected model's score.
    const selected = selections.get(row.requested) ?? {
      attempts: 0,
      direct: 0,
    };
    selected.attempts++;
    if (row.served === row.requested && r) {
      selected.direct++;
    }
    selections.set(row.requested, selected);
    const group = JSON.stringify([row.requested, row.served]);
    const members = groups.get(group) ?? [];
    members.push(row);
    groups.set(group, members);
  }
  return {
    revision: rows[0].revision,
    taskHash: rows[0].taskHash,
    byRoute: [...groups.values()].map((members) => ({
      requested: members[0].requested,
      served: members[0].served,
      ...summarize(members),
    })),
    bySelection: [...selections].map(([requested, { attempts, direct }]) => ({
      requested,
      attempts,
      directSuccessRate: direct / attempts,
    })),
  };
}
