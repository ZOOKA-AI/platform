import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentPreview } from "@/components/document-preview";
import type { Document } from "@/lib/db/schema";

const mocks = vi.hoisted(() => ({
  versions: undefined as Document[] | undefined,
  editorContent: vi.fn(),
  reread: vi.fn(),
  setArtifact: vi.fn(),
}));

vi.mock("swr", () => ({
  default: () => ({
    data: mocks.versions,
    isLoading: false,
    error: undefined,
    mutate: mocks.reread,
  }),
}));
vi.mock("@/hooks/use-artifact", () => ({
  useArtifact: () => ({
    artifact: {
      documentId: "init",
      content: "",
      title: "",
      kind: "text",
      status: "idle",
      isVisible: false,
    },
    setArtifact: mocks.setArtifact,
  }),
}));

// Exercise the actual preview card, including its header and version selection.
// The browser-only editors are rendering boundaries; Markdown conversion has a
// separate regression suite and no DOM or model service is needed here.
vi.mock("@/components/text-editor", () => ({
  Editor: ({ content }: { content: string }) => {
    mocks.editorContent(content);
    return createElement("pre", { "data-testid": "preview-editor" }, content);
  },
}));
vi.mock("@/components/code-editor", () => ({ CodeEditor: () => null }));
vi.mock("@/components/image-editor", () => ({ ImageEditor: () => null }));
vi.mock("@/components/sheet-editor", () => ({ SpreadsheetEditor: () => null }));

const DOCUMENT_ID = "33333333-3333-4333-8333-333333333333";

function version(index: number, title: string, content: string): Document {
  return {
    id: DOCUMENT_ID,
    createdAt: new Date(Date.UTC(2026, 11, 8, 0, 0, index)),
    title,
    content,
    kind: "text",
    organizationId: "44444444-4444-4444-8444-444444444444",
    userId: "55555555-5555-4555-8555-555555555555",
  };
}

function renderPreview() {
  return renderToStaticMarkup(
    createElement(DocumentPreview, {
      isReadonly: false,
      result: { id: DOCUMENT_ID, title: "Original tool title", kind: "text" },
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.versions = undefined;
});

describe("saved document preview version", () => {
  it("shows the newest saved title and Arabic body from ascending API versions", () => {
    const oldest = version(1, "العنوان القديم", "# النص القديم");
    const middle = version(2, "عنوان وسيط", "# نسخة وسطية");
    const latest = version(
      3,
      "العنوان المحدّث",
      "# العنوان الجديد\n\n- العنصر الأول\n- العنصر الثاني\n\n**تنسيق محفوظ**"
    );
    mocks.versions = [oldest, middle, latest];

    const html = renderPreview();

    expect(html).toContain(latest.title);
    expect(mocks.editorContent).toHaveBeenCalledWith(latest.content);
    expect(html).toContain("العنوان الجديد");
    expect(html).toContain("العنصر الثاني");
    expect(html).not.toContain(oldest.title);
    expect(html).not.toContain("النص القديم");
    expect(html).not.toContain(middle.title);
    expect(mocks.versions).toEqual([oldest, middle, latest]);
  });

  it("still displays a document with one saved version", () => {
    const single = version(1, "مستند واحد", "# محتوى النسخة الوحيدة");
    mocks.versions = [single];

    const html = renderPreview();

    expect(html).toContain(single.title);
    expect(mocks.editorContent).toHaveBeenCalledWith(single.content);
    expect(html).not.toContain("NOT_VERIFIED");
  });

  it.each([
    { label: "not loaded", versions: undefined },
    { label: "empty result", versions: [] },
  ])("keeps absent saved versions unverified ($label)", ({ versions }) => {
    mocks.versions = versions;

    const html = renderPreview();

    expect(html).toContain("NOT_VERIFIED");
    expect(html).toContain("No saved content");
    expect(mocks.editorContent).not.toHaveBeenCalled();
  });

  it.each(["", "   "])(
    "shows the latest saved empty manual revision (%j)",
    (content) => {
      mocks.versions = [
        version(1, "Old document", "Previously saved text"),
        version(2, "Empty revision", content),
      ];

      const html = renderPreview();

      expect(html).not.toContain("NOT_VERIFIED");
      expect(html).toContain("Empty revision");
      expect(html).not.toContain("Previously saved text");
      expect(mocks.editorContent).toHaveBeenCalledWith(content);
    }
  );

  it("keeps a revision with missing content unverified", () => {
    mocks.versions = [{ ...version(1, "Missing content", ""), content: null }];

    const html = renderPreview();

    expect(html).toContain("NOT_VERIFIED");
    expect(mocks.editorContent).not.toHaveBeenCalled();
  });

  it.each(["", "   "])(
    "keeps an isolated title-only revision unverified (%j)",
    (content) => {
      mocks.versions = [version(1, "Title only", content)];

      const html = renderPreview();

      expect(html).toContain("NOT_VERIFIED");
      expect(mocks.editorContent).not.toHaveBeenCalled();
    }
  );

  it.each(["same timestamp", "newer timestamp", "different document"])(
    "does not use invalid content history as evidence for an empty revision (%s)",
    (history) => {
      const prior = version(
        history === "newer timestamp" ? 3 : 2,
        "Unrelated history",
        "Existing text"
      );
      if (history === "different document") {
        prior.id = "88888888-8888-4888-8888-888888888888";
        prior.createdAt = new Date(Date.UTC(2026, 11, 8, 0, 0, 1));
      }
      mocks.versions = [prior, version(2, "Empty revision", "")];

      const html = renderPreview();

      expect(html).toContain("NOT_VERIFIED");
      expect(mocks.editorContent).not.toHaveBeenCalled();
    }
  );
});
