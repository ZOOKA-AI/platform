import { readFileSync, writeFileSync } from "node:fs";
const p = JSON.parse(readFileSync("package.json", "utf8"));
const expected = {
  "@opentelemetry/api-logs": "^0.200.0",
  "@opentelemetry/instrumentation": "^0.208.0",
  "@opentelemetry/sdk-logs": "^0.208.0",
  "@sentry/nextjs": "11.9.0"
};
for (const [name, version] of Object.entries(expected)) {
  if (p.dependencies[name] !== version) throw new Error("Baseline dependency changed: " + name);
}
Object.assign(p.dependencies, {
  "@opentelemetry/api-logs": "^0.219.0",
  "@opentelemetry/instrumentation": "0.219.0",
  "@opentelemetry/sdk-logs": "0.219.0",
  "@sentry/nextjs": "11.20.0"
});
// Preserve all existing main dependency overrides and unrelated dependencies.
// The original PR pins are a candidate only, subject to registry, peer and audit checks.
writeFileSync("package.json", JSON.stringify(p, null, 2) + "\n");
