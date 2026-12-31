import { defineConfig } from "vitest/config";
import base from "../../../vitest.config.mts";

const required = [
  "scripts/qa/v6-windows/browser.test.mjs",
  "scripts/qa/v6-windows/portability.test.mjs",
  "tests/unit/agent-completion-evidence.test.ts",
  "tests/unit/agent-default-scopes.test.ts",
  "tests/unit/agent-execution-reliability.test.ts",
  "tests/unit/agent-permission-boundaries.test.ts",
  "tests/unit/agent-progress-guard.test.ts",
  "tests/unit/agent-tool-assignment.test.ts",
  "tests/unit/agent-tool-exclusions.test.ts",
  "tests/unit/agent-tool-focus.test.ts",
  "tests/unit/browser-embed-policy.test.ts",
  "tests/unit/browser-evidence-access.test.ts",
  "tests/unit/browser-remote.test.ts",
  "tests/unit/browser-resume.test.ts",
  "tests/unit/browser-runtime-lazy-load.test.ts",
  "tests/unit/browser-session.test.ts",
  "tests/unit/browser-task-view.test.ts",
  "tests/unit/browser-tools.test.ts",
  "tests/unit/chat-browser-sharing.test.ts",
  "tests/unit/chat-tenant-render.test.ts",
  "tests/unit/chat-visibility-confirmation.test.ts",
  "tests/unit/chat-visibility-navigation.test.ts",
  "tests/unit/chat-reload.test.ts",
  "tests/unit/tool-execution-card.test.ts",
  "tests/unit/code-document.test.ts",
  "tests/unit/code-import.test.ts",
  "tests/unit/code-picker.test.ts",
  "tests/unit/computer-metering.test.ts",
  "tests/unit/computer-runtime.test.ts",
  "tests/unit/file-download-links.test.ts",
  "tests/unit/files-route.test.ts",
  "tests/unit/live-native-bridge.test.ts",
  "tests/unit/live-session-console.test.ts",
  "tests/unit/outbound-guard.test.ts",
  "tests/unit/outbound-surfaces.test.ts",
  "tests/unit/run-code-settlement.test.ts",
  "tests/unit/streamed-workspace-tool-phases.test.ts",
  "tests/unit/uploads.test.ts",
];

// Vitest can exit successfully if a single requested file is gone or skipped.
const requireEveryTest = {
  onTestRunEnd(modules) {
    const passed = new Set();
    for (const file of modules) {
      const tests = [...file.children.allTests()];
      if (
        file.state() === "passed" &&
        tests.length > 0 &&
        tests.every((test) => test.result().state === "passed")
      ) {
        passed.add(file.relativeModuleId.replaceAll("\\", "/"));
      }
    }
    const incomplete = required.filter((path) => !passed.has(path));
    if (incomplete.length) {
      throw new Error(`Missing or incomplete suites: ${incomplete.join(", ")}`);
    }
  },
};

export default defineConfig({
  ...base,
  envDir: false,
  test: {
    ...base.test,
    include: required,
    allowOnly: false,
    maxWorkers: 2,
    reporters: ["default", requireEveryTest],
    silent: true,
  },
});
