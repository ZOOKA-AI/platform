import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  collectDocumentEvidence,
  storedDocumentEvidence,
} from "@/lib/artifacts/source-evidence";
import {
  assertSourceContent,
  evidencePrompt,
} from "@/lib/artifacts/source-validation";

const request =
  "اقرأ ملفي vercel.json وnext.config.ts من GitHub ZOOKA-AI/platform واستخرج schedule وoutput ثم أنشئ مستندًا خاصًا واحدًا واكتب فيه النتيجة ثم عدله بعد موافقتي واقرأه.";
function file(path: string, content: string) {
  return {
    toolName: "readGitHubFile",
    input: { owner: "ZOOKA-AI", repo: "platform", path },
    output: { path, content, type: "file", extra: "not-in-prompt" },
  };
}
const first = file(
  "vercel.json",
  JSON.stringify({ crons: [{ schedule: "15 3 * * 1" }] })
);
const second = file(
  "next.config.ts",
  '// output: "export",\nconst config = {\n  output: "standalone",\n};'
);
const results = [first, second];

test("reuses only the matching completed reads on approval and keeps configuration values", () => {
  const evidence = collectDocumentEvidence(request, results);
  expect(evidence?.facts).toEqual([
    { field: "schedule", value: "15 3 * * 1" },
    { field: "output", value: "standalone" },
  ]);
  if (!evidence) {
    throw new Error("missing evidence");
  }
  expect(evidencePrompt(request, evidence)).not.toContain("not-in-prompt");
  const parts = results.map(({ toolName, input, output }) => ({
    type: `tool-${toolName}`,
    state: "output-available",
    input,
    output,
  }));
  expect(storedDocumentEvidence(request, parts)).toEqual(evidence);
  expect(
    storedDocumentEvidence(request, [
      ...parts.slice(0, 1),
      { ...parts[1], state: "input-available" },
    ])
  ).toBeUndefined();
  expect(() =>
    assertSourceContent("جدولة 15 3 * * 1\noutput = standalone", evidence)
  ).not.toThrow();
  for (const text of [
    "لا أستطيع قراءة الملفات أو إنشاء مستند",
    "15 3 * * 1\nstandalone\nI cannot read these files",
    "0 2 * * * standalone",
    "15 3 * * 1 export",
    "15 3 * * 1 standalone\n0 2 * * *",
    "تمت الكتابة",
  ]) {
    expect(() => assertSourceContent(text, evidence)).toThrow(
      "document_source_mismatch"
    );
  }
});
test("exercises the actual checked-out source pair without executing either file", () => {
  const evidence = collectDocumentEvidence(
    request,
    ["vercel.json", "next.config.ts"].map((path) =>
      file(path, readFileSync(path, "utf8"))
    )
  );
  expect(evidence?.facts.map((f) => f.field)).toEqual(["schedule", "output"]);
});
test("missing, ambiguous, unrelated, failed and duplicate reads cannot satisfy the writer", () => {
  for (const items of [
    [first],
    [first, first],
    [first, second, second],
    [first, { ...second, input: { ...second.input, repo: "other" } }],
    [
      first,
      { ...second, output: { ...second.output, error: "access denied" } },
    ],
    [
      first,
      file("next.config.ts", '// output: "standalone",\noutput: computed(),'),
    ],
    [file("vercel.json", "{"), second],
  ]) {
    expect(collectDocumentEvidence(request, items)).toBeUndefined();
  }
});
