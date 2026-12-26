import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Invoked once Chromium is installed. Never discover other suites or read
// a remote browser configuration in this isolated receipt test.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("../../", import.meta.url)),
      "server-only": fileURLToPath(
        new URL("../support/server-only-stub.ts", import.meta.url)
      ),
    },
  },
  test: {
    include: ["tests/qa/browser-local-receipt.test.ts"],
    testTimeout: 45_000,
  },
});
