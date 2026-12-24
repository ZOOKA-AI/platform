import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";

const directory = "app/document-layout-check";
if (existsSync(directory)) {
  throw new Error(
    "Inspect the existing local document fixture before running this check."
  );
}
mkdirSync(directory);
try {
  writeFileSync(
    `${directory}/page.tsx`,
    'export { default } from "@/tests/layout/document-fixture";\n'
  );
  const result = spawnSync(
    "pnpm",
    [
      "exec",
      "playwright",
      "test",
      "tests/e2e/document-layout.test.ts",
      "--project=e2e",
      "--workers=1",
      "--reporter=line",
    ],
    {
      stdio: "inherit",
      env: { ...process.env, DOCUMENT_LAYOUT_TEST: "1" },
    }
  );
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
