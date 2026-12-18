/**
 * node --import tsx scripts/acceptance/compare-document-runs.ts < sanitized.json
 * Supply a JSON array of DocumentRun receipts, including every failure. See
 * tests/unit/document-model-comparison.test.ts for synthetic examples.
 * The report checks the supplied record. It cannot authenticate its source.
 */
import { readFileSync } from "node:fs";
import { compareDocumentRuns } from "../../lib/ai/benchmarks/document-runs";

try {
  const report = compareDocumentRuns(JSON.parse(readFileSync(0, "utf8")));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  // Never repeat untrusted input or raw validation details.
  console.error(
    error instanceof Error && /^[a-z_]+$/.test(error.message)
      ? error.message
      : "invalid_document_receipts"
  );
  process.exitCode = 1;
}
