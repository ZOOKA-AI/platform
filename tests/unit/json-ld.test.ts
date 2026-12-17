import assert from "node:assert/strict";
import { test } from "vitest";
import { jsonLd } from "@/lib/seo/json-ld";

test("structured data cannot close its own script tag", () => {
  const out = jsonLd({
    name: "</script><script>alert(1)</script>",
    note: "a & b > c",
  });
  assert.equal(out.includes("</script>"), false);
  assert.equal(out.includes("<"), false);
  assert.deepEqual(JSON.parse(out), {
    name: "</script><script>alert(1)</script>",
    note: "a & b > c",
  });
});

test("line separators are escaped and round-trip", () => {
  const value = { text: "a\u2028b\u2029c" };
  const out = jsonLd(value);
  assert.equal(/[\u2028\u2029]/.test(out), false);
  assert.deepEqual(JSON.parse(out), value);
});
