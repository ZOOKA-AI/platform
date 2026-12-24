import { expect, it } from "vitest";
import { progressGuard } from "@/lib/ai/agent/progress-guard";
import { singleDocumentRequested } from "@/lib/artifacts/request-intent";
import {
  collectDocumentEvidence,
  storedDocumentEvidence,
} from "@/lib/artifacts/source-evidence";

const request =
  "اقرأ الملفين vercel.json و app/manifest.ts من مستودع example/demo على GitHub. أنشئ مستندًا نصيًا واحدًا داخل محرر مستندات زوكا بعنوان ملخص خاص. ضع قيمة cron وقيمة display كما قرأتهما. احفظ المستند الخاص داخل زوكا فقط.";
function file(path: string, content: string) {
  return {
    toolName: "readGitHubFile",
    input: { owner: "example", repo: "demo", path },
    output: { type: "file", path, content },
  };
}
const schedule = file(
  "vercel.json",
  JSON.stringify({ crons: [{ schedule: "15 3 * * *" }] })
);
const manifest = file(
  "app/manifest.ts",
  'return {\n display: "minimal-ui",\n}'
);
const tools = ["readGitHubFile", "createDocument", "readDocument"];

it("treats the name of Zooka’s editor as a location, not a second document", () => {
  expect(singleDocumentRequested(request)).toBe(true);
  expect(
    singleDocumentRequested("أنشئ مستندات خاصة داخل محرر مستندات زوكا")
  ).toBe(false);
  expect(
    singleDocumentRequested(
      "أنشئ مستندًا خاصًا وتقريرًا آخر داخل محرر مستندات زوكا"
    )
  ).toBe(false);
  const reads = [manifest, schedule];
  const steps = [{ toolCalls: reads, toolResults: reads }];
  expect(progressGuard(steps, tools, request)?.activeTools).toEqual([
    "createDocument",
  ]);
  for (const text of [request, request.replace("و app", "وapp")]) {
    const evidence = collectDocumentEvidence(text, reads);
    expect(evidence?.facts).toEqual([
      { field: "schedule", value: "15 3 * * *" },
      { field: "display", value: "minimal-ui" },
    ]);
    expect(
      evidence?.excerpts.split("\n").map((row) => JSON.parse(row).path)
    ).toEqual(["vercel.json", "app/manifest.ts"]);
  }
});

it("requires all named successful reads before any source material reaches the writer", () => {
  for (const reads of [
    [schedule, schedule],
    [manifest],
    [manifest, { ...schedule, input: { ...schedule.input, repo: "other" } }],
    [
      schedule,
      { ...manifest, output: { ...manifest.output, error: "denied" } },
    ],
    [
      schedule,
      { ...manifest, output: { ...manifest.output, path: "other.ts" } },
    ],
  ]) {
    expect(collectDocumentEvidence(request, reads)).toBeUndefined();
  }
  const stored = [manifest, schedule].map((r) => ({
    ...r,
    type: "tool-readGitHubFile",
    state: "output-available",
  }));
  expect(storedDocumentEvidence(request, stored)?.facts).toHaveLength(2);
  expect(
    storedDocumentEvidence(request, [
      stored[0],
      { type: "tool-updateDocument" },
      stored[1],
    ])
  ).toBeUndefined();
  expect(
    storedDocumentEvidence(request, [
      { ...stored[0], state: "output-error" },
      stored[1],
    ])
  ).toBeUndefined();
});
it("keeps all four records parseable, bounded and free of provider keys, inputs and metadata", () => {
  const paths = ["a.md", "b.md", "c.md", "d.md"];
  const text =
    "Read a.md b.md c.md d.md from GitHub example/demo then write one private document.";
  const key = ["ghp", "a".repeat(40)].join("_");
  const reads = paths.map((path) =>
    file(path, `${key} abc ${'"'.repeat(6000)}`)
  );
  const result = collectDocumentEvidence(text, reads)?.excerpts;
  expect(result).toBeDefined();
  expect(result?.length).toBeLessThanOrEqual(12_003);
  expect(result).not.toContain(key);
  expect(result).not.toContain("example");
  expect(result?.split("\n").map((row) => JSON.parse(row).path)).toEqual(paths);
});
