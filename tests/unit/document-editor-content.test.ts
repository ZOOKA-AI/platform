import { DOMParser } from "prosemirror-model";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentSchema } from "@/lib/editor/config";
import { buildDocumentFromContent } from "@/lib/editor/functions";
import { requireTestFixture } from "./require-test-fixture";

// Decoration widgets do not participate in Markdown conversion.
vi.mock("@/lib/editor/suggestions", () => ({
  createSuggestionWidget: vi.fn(),
}));

describe("synchronous document editor content", () => {
  let container: { innerHTML: string };

  beforeEach(() => {
    container = { innerHTML: "" };
    vi.stubGlobal("document", { createElement: vi.fn(() => container) });

    // Exercise the real Response, Streamdown and React server renderer. Only the
    // DOM/ProseMirror parsing boundary is stubbed in this Node-only suite.
    vi.spyOn(DOMParser.fromSchema(documentSchema), "parse").mockReturnValue(
      requireTestFixture(documentSchema.topNodeType.createAndFill())
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("passes saved Arabic content to the editor before any React effect", () => {
    buildDocumentFromContent(
      "هذا مستند اختبار مصطنع.\nرمز التحقق: QA-DOC-20261207-1"
    );

    expect(container.innerHTML).toContain("هذا مستند اختبار مصطنع.");
    expect(container.innerHTML).toContain("رمز التحقق: QA-DOC-20261207-1");
  });

  it("keeps Markdown structure when reopening a saved document", () => {
    buildDocumentFromContent("# Saved heading\n\n**Verified text**");

    expect(container.innerHTML).toMatch(/<h1\b[^>]*>Saved heading<\/h1>/);
    expect(container.innerHTML).toMatch(
      /<strong\b[^>]*>Verified text<\/strong>/
    );
  });

  it("renders fenced code synchronously for the editor parser", () => {
    buildDocumentFromContent("```text\nQA-FENCED-CODE\nsecond line\n```");

    expect(container.innerHTML).toMatch(
      /<pre\b[^>]*>\s*<code\b[^>]*>QA-FENCED-CODE\nsecond line\n<\/code>\s*<\/pre>/
    );
  });

  it("retains inline code as a semantic code element", () => {
    buildDocumentFromContent("Use `QA-INLINE-CODE` here.");

    expect(container.innerHTML).toMatch(/<code\b[^>]*>QA-INLINE-CODE<\/code>/);
    expect(container.innerHTML).toContain("Use ");
    expect(container.innerHTML).toContain(" here.");
  });

  it("converts the latest saved content on subsequent reads", () => {
    buildDocumentFromContent("QA-DOC-original");
    expect(container.innerHTML).toContain("QA-DOC-original");

    buildDocumentFromContent("QA-DOC-updated");
    expect(container.innerHTML).toContain("QA-DOC-updated");
    expect(container.innerHTML).not.toContain("QA-DOC-original");
  });

  it("retains the existing HTML sanitization during static conversion", () => {
    buildDocumentFromContent(
      '<script>alert("synthetic")</script>\n\n<img src="x" onerror="alert(1)">\n\nSafe document text'
    );

    expect(container.innerHTML).toContain("Safe document text");
    expect(container.innerHTML).not.toContain("<script");
    expect(container.innerHTML).not.toContain("onerror");
  });
});
