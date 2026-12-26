import { expect, test } from "vitest";
import { prepareCodeImport } from "@/lib/chat/code-import";
import { validateRun } from "@/lib/computer/runtime";
import { safeUploadName } from "@/lib/uploads";

function validateComputerFile(name) {
  return validateRun({
    organizationId: "qa-a",
    language: "node",
    code: "console.log(42)",
    files: [{ name, content: "fixture" }],
  });
}

test.each([
  "C:\\Users\\QA\\main.js",
  "C:main.js",
  "\\\\fileserver\\share\\main.js",
  "dir\\..\\main.js",
  "main.js:stream.js",
])("chat and Computer reject the Windows path %s", (name) => {
  expect(() => prepareCodeImport(name, "fixture")).toThrow("CODE_NAME");
  expect(validateComputerFile(name)).toBe("invalid_file_name");
});

test("chat rejects reserved Windows device names even with another extension", () => {
  for (const name of [
    "Con.test.js",
    "PRN .ps1",
    "aux.md",
    "com1.ts",
    "LPT9.py",
  ]) {
    expect(() => prepareCodeImport(name, "fixture")).toThrow("CODE_NAME");
  }
});

test("Windows file picker names preserve Arabic and discard the fake upload path", () => {
  const name = "برنامج تجريبي.ps1";
  const content = '\uFEFFWrite-Output "مرحبا"\r\n';
  expect(prepareCodeImport(name, content)).toMatchObject({ name, content });
  expect(validateComputerFile(name)).toBeNull();
  expect(safeUploadName("C:\\fakepath\\ملف تجريبي.png", "png")).toBe(
    "ملف-تجريبي.png"
  );
});
