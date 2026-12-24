import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  collectDocumentEvidence,
  type DocumentEvidence,
} from "@/lib/artifacts/source-evidence";
import { assertSourceContent } from "@/lib/artifacts/source-validation";

function receipt(path: string, content: string) {
  return {
    toolName: "readGitHubFile",
    input: { owner: "example", repo: "demo", path },
    output: { type: "file", path, content },
  };
}
function evidenceFor(files: ReturnType<typeof receipt>[], fields: string) {
  const names = files.map((item) => item.input.path).join(" و");
  return collectDocumentEvidence(
    `اقرأ ${names} من GitHub example/demo ثم أنشئ مستندًا خاصًا واحدًا. ${fields}`,
    files
  );
}
const request = "ضع قيمة cron وقيمة display كما قرأتهما";
const values: DocumentEvidence = {
  excerpts: "",
  facts: [
    { field: "schedule", value: "0 2 * * *" },
    { field: "display", value: "standalone" },
  ],
};
const valid = "cron: 0 2 * * *\ndisplay: standalone";

it("reads both literal settings from the project without executing the TS manifest", () => {
  const evidence = evidenceFor(
    ["vercel.json", "app/manifest.ts"].map((path) =>
      receipt(path, readFileSync(path, "utf8"))
    ),
    request
  );
  expect(evidence?.facts.map((item) => item.field)).toEqual([
    "schedule",
    "display",
  ]);
});

it("ignores commented properties and strings while reading a compact object", () => {
  const content = `/* display: "fullscreen", */
  const sample = 'display: "browser"';
  // display: "browser"
  return {start_url: "https://example.test",display:'minimal-ui'};`;
  expect(
    evidenceFor([receipt("manifest.ts", content)], request)?.facts
  ).toEqual([{ field: "display", value: "minimal-ui" }]);
});

it.each([
  ["manifest.ts", 'return {display: "browser" + suffix};'],
  ["manifest.ts", '/*\n display: "standalone",\n*/'],
  ["manifest.ts", 'return {display:"standalone",display:"browser"}'],
  ["manifest.ts", "return {display: dynamicValue}"],
  ["manifest.ts", 'return {display: "standalone", ...override}'],
  [
    "vercel.json",
    '{"crons":[{"schedule":"0 2 * * *"}, {"schedule":"0 4 * * *"}]}',
  ],
  ["vercel.json", '{"crons":['],
])(
  "does not validate a missing or ambiguous literal from %s",
  (path, content) => {
    expect(evidenceFor([receipt(path, content)], request)).toBeUndefined();
    expect(
      evidenceFor([receipt(path, content)], "Summarize the supplied source")
    ).toBeDefined();
  }
);

it.each([
  "cron: 10 2 * * *; display: standalone",
  "cron: 0 2 * * */2; display: standalone",
  "cron: 0 2 * * *; display: nonstandalone",
  "cron: 0 2 * * *; display: standalone-alt",
  "cron: standalone; display: 0 2 * * *",
  "cron: 0 2 * * *; display: browser; previous display: standalone",
  "cron: 0 2 * * *; display: standalone or fullscreen",
  "cron: 0 3 * * *; display: standalone; previous value 0 2 * * *",
  `تعذّر عليّ قراءة الملفات. ${valid}`,
  `ما قدرتش أقرأ الملفين. ${valid}`,
  `I couldn’t access the files. ${valid}`,
  `The files could not be read. ${valid}`,
])("does not admit a contradictory draft %s", (text) => {
  expect(() => assertSourceContent(text, values)).toThrow(
    "document_source_mismatch"
  );
});

it.each([
  valid,
  "cron: **0 2 * * *** and display: **standalone**",
  "قيمة cron هي `0 2 * * *` وقيمة display هي `standalone`.",
  "| **cron** | `0 2 * * *` |\n| **display** | `standalone` |",
  "0 2 * * *\nstandalone",
])("allows correct literal values %s", (text) => {
  expect(() => assertSourceContent(text, values)).not.toThrow();
});

it("retains leading wildcard cron expressions", () => {
  const evidence = evidenceFor(
    [receipt("vercel.json", '{"crons":[{"schedule":"* * * * *"}]}')],
    request
  );
  expect(evidence?.facts).toEqual([{ field: "schedule", value: "* * * * *" }]);
  if (evidence) {
    expect(() =>
      assertSourceContent("cron: * * * * *", evidence)
    ).not.toThrow();
  }
});

it("retains schedule and output checks and rejects swapped fields", () => {
  const evidence: DocumentEvidence = {
    excerpts: "",
    facts: [
      { field: "schedule", value: "0 2 * * *" },
      { field: "output", value: "standalone" },
    ],
  };
  for (const text of [
    "schedule: standalone; output: 0 2 * * *",
    "0 2 * * *\noutput: standalone\n1 2 * * *",
    "0 2 * * *\noutput: standalone or export",
  ]) {
    expect(() => assertSourceContent(text, evidence)).toThrow(
      "document_source_mismatch"
    );
  }
});
