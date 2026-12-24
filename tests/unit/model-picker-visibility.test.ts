import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

/**
 * F4 from the owner's real-user pass: the picker filtered unavailable models out silently, so the
 * owner saw a list that looked complete ("only AUTO") with no way to tell what was blocked. The
 * dialog now lists every model and writes the reason on each blocked one. This is a source-level
 * guard because the picker is a client component and its list is built inline.
 */
const source = readFileSync("components/multimodal-input.tsx", "utf8");

describe("model picker visibility", () => {
  test("every model is rendered, not only the servable ones", () => {
    expect(source).toContain("providerModels.map((model) =>");
    expect(source).not.toContain(
      "providerModels.filter((model) => !unavailable.has(model.id))"
    );
  });

  test("a blocked model is shown disabled with a reason", () => {
    expect(source).toMatch(/data-testid=\{`model-blocked-\$\{model\.id\}`\}/);
    expect(source).toContain("aria-disabled");
    expect(source).toContain("يحتاج خطة مدفوعة");
    expect(source).toContain("البوابة لا تسمح بهذا النموذج");
  });

  test("the dialog states how many models are available and how many are blocked", () => {
    expect(source).toContain('data-testid="model-availability-summary"');
    expect(source).toContain("متاح ·");
  });

  test("a servable model still selects and is remembered", () => {
    expect(source).toContain('setCookie("chat-model", model.id)');
  });
});
