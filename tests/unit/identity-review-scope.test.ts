import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const source = resolve("lib/legal-entity.ts");
const modulePath = "./brand-identity.generated";
const generated = resolve("lib/brand-identity.generated.ts");
const contract = resolve("types/license-review/brand-identity.generated.d.ts");

function parsed(file: string) {
  const config = ts.getParsedCommandLineOfConfigFile(
    file,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic() {
        throw new Error("Could not load the TypeScript configuration");
      },
    }
  );
  if (!config || config.errors.length !== 0) {
    throw new Error("Invalid TypeScript project");
  }
  return config;
}

// Simulate a checkout without the licensed module even inside trusted CI.
// Only filename resolution is checked. The actual private file is never read.
function withoutIdentity(config: ts.ParsedCommandLine) {
  const resolved = ts.resolveModuleName(modulePath, source, config.options, {
    ...ts.sys,
    fileExists: (path) =>
      resolve(path) !== generated && ts.sys.fileExists(path),
  }).resolvedModule?.resolvedFileName;
  return resolved ? resolve(resolved) : undefined;
}

describe("Source-only type checks for the licensed identity", () => {
  it("cannot supply the release compiler with an implementation", () => {
    expect(withoutIdentity(parsed("tsconfig.json"))).toBeUndefined();
    expect(withoutIdentity(parsed("tsconfig.review.json"))).toBe(contract);
  });

  it("keeps the same checked files, strictness and compiler settings", () => {
    const main = parsed("tsconfig.json");
    const review = parsed("tsconfig.review.json");
    expect(review.fileNames.toSorted()).toEqual(main.fileNames.toSorted());
    expect(review.options.noEmit).toBe(true);
    expect(review.options.strict).toBe(true);
    const { configFilePath, rootDirs, ...options } = review.options;
    expect(typeof configFilePath === "string" && resolve(configFilePath)).toBe(
      resolve("tsconfig.review.json")
    );
    expect(rootDirs?.map((root) => resolve(root))).toEqual([
      resolve("lib"),
      resolve("types/license-review"),
    ]);
    const {
      configFilePath: _mainPath,
      rootDirs: _mainRoots,
      ...mainOptions
    } = main.options;
    expect(options).toEqual({
      ...mainOptions,
      incremental: false,
    });
  });

  it("declares only the fields consumed by the official legal entity module", () => {
    const text = readFileSync(source, "utf8");
    const expected: Record<string, boolean> = {};
    function visit(node: ts.Node) {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        ["sealed", "optional"].includes(node.expression.text)
      ) {
        const field = node.arguments[0];
        if (!field || !ts.isStringLiteral(field)) {
          throw new Error("Expected an explicit identity field");
        }
        expected[field.text] = node.expression.text === "optional";
      }
      ts.forEachChild(node, visit);
    }
    visit(ts.createSourceFile(source, text, ts.ScriptTarget.Latest));
    expect(Object.keys(expected).length).toBeGreaterThan(0);
    const raw = readFileSync(contract, "utf8");
    const tree = ts.createSourceFile(contract, raw, ts.ScriptTarget.Latest);
    expect(tree.statements).toHaveLength(1);
    const first = tree.statements[0];
    if (!ts.isVariableStatement(first)) {
      throw new Error("Expected a declaration only");
    }
    const declarations = first.declarationList.declarations;
    expect(declarations).toHaveLength(1);
    const declaration = declarations[0];
    expect(declaration.initializer).toBeUndefined();
    expect(declaration.name.getText(tree)).toBe("IDENTITY");
    if (!(declaration.type && ts.isTypeLiteralNode(declaration.type))) {
      throw new Error("Expected a type for the licensed input");
    }
    const fields = declaration.type.members.map((entry) => {
      if (!ts.isPropertySignature(entry)) {
        throw new Error("Unexpected licensed field declaration");
      }
      const optional = Boolean(entry.questionToken);
      expect(entry.type?.getText(tree)).toBe(
        optional ? "string | null" : "string"
      );
      return [entry.name.getText(tree), optional];
    });
    expect(Object.fromEntries(fields)).toEqual(expected);
  });

  it("keeps release validation independent of the review command", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
    expect(scripts.prebuild).toBe(
      "node scripts/unseal-identity.mjs && node scripts/check-placeholders.mjs && node scripts/audit/verify-preview-database.mjs --release-build"
    );
    expect(scripts.build).toBe("next build");
    expect(scripts["typecheck:review"]).toBe(
      "tsc --project tsconfig.review.json --noEmit"
    );
    const gate = readFileSync(".github/workflows/gate.yml", "utf8");
    expect(gate).not.toMatch(/tsconfig\.review|typecheck:review/);
    expect(gate).toContain("pnpm exec tsc --noEmit");
    expect(gate).toContain("pnpm build");
    expect(readFileSync("next.config.ts", "utf8")).not.toMatch(
      /tsconfig\.review|ignoreBuildErrors:\s*true/
    );
  });
});
