import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { test } from "vitest";

/**
 * Production must never ship developer diagnostics.
 *
 * These checks cover app dependencies and emitted assets. They do not identify
 * overlays injected by a hosting provider or browser extension at runtime.
 */
const ROOT = process.cwd();
const BUILD = join(ROOT, ".next");
const MARKERS = [
  "vercel-toolbar",
  "vercel-live-feedback",
  "react-scan",
  "reactScan",
  "why-did-you-render",
  "@vercel/toolbar",
];

const walk = (dir: string, out: string[] = []): string[] => {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    const s = statSync(p);
    if (s.isDirectory()) {
      walk(p, out);
    } else if (/\.(js|mjs|css)$/.test(entry)) {
      out.push(p);
    }
  }
  return out;
};

test("no dev-diagnostics library is a dependency", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  const offenders = Object.keys(all).filter((name) =>
    [
      "react-scan",
      "@vercel/toolbar",
      "why-did-you-render",
      "react-devtools-core",
    ].includes(name)
  );
  assert.deepEqual(
    offenders,
    [],
    `dev diagnostics must not be dependencies: ${offenders.join(", ")}`
  );
});

const chunks = join(BUILD, "static");
test("the built client bundle carries no diagnostic overlay", {
  skip: !existsSync(chunks) && process.env.GITHUB_WORKFLOW !== "gate",
}, () => {
  const files = walk(chunks);
  assert.ok(
    files.some((file) => /\.m?js$/.test(file)),
    "no client JavaScript found after build"
  );
  const found: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const marker of MARKERS) {
      if (text.includes(marker)) {
        found.push(`${file}:${marker}`);
      }
    }
  }
  assert.deepEqual(
    found,
    [],
    `diagnostics leaked into the client bundle: ${found.slice(0, 5).join(", ")}`
  );
});

test("the retry control only exists as a reaction to a failed request", () => {
  const source = readFileSync(
    join(ROOT, "components/multimodal-input.tsx"),
    "utf8"
  );
  const tree = ts.createSourceFile(
    "input.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const controls: ts.JsxAttribute[] = [];
  function visit(node: ts.Node) {
    if (
      ts.isJsxAttribute(node) &&
      node.name.getText() === "data-testid" &&
      node.initializer &&
      ts.isStringLiteral(node.initializer) &&
      node.initializer.text === "retry-response"
    ) {
      controls.push(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.equal(controls.length, 1, "exactly one retry control");
  for (let child: ts.Node = controls[0]; child.parent; child = child.parent) {
    const guard = child.parent;
    if (
      !ts.isBinaryExpression(guard) ||
      guard.right !== child ||
      guard.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      continue;
    }
    const condition = guard.left;
    if (
      ts.isBinaryExpression(condition) &&
      ts.isIdentifier(condition.left) &&
      condition.left.text === "status" &&
      condition.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
      ts.isStringLiteral(condition.right) &&
      condition.right.text === "error"
    ) {
      return;
    }
  }
  assert.fail("the retry control must be inside the error-status guard");
});
