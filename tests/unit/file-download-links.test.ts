import { describe, expect, test } from "vitest";

/**
 * Production 2026-12-03: `exportDocument` returned a relative `/api/files/...`, the model wrote
 * `https://platform.zoka.ai/api/files/...` in its reply, and a customer who clicked it left
 * zooka-ai.com with the file path. These tests pin the three defences: an absolute URL from the
 * request origin, a same-origin rewrite of any host the model invents, and a download control
 * that does not depend on the prose at all.
 */

import { absoluteFileUrl, blobPathToUrl } from "@/lib/blob-path";
import { sameOriginFileLinks, sanitizeText } from "@/lib/utils";

const PATH = blobPathToUrl("org_one/exports/1700-خطة.docx");

describe("absoluteFileUrl", () => {
  test("pins a file path to the app origin", () => {
    expect(absoluteFileUrl(PATH, "https://zooka-ai.com")).toBe(
      `https://zooka-ai.com${PATH}`
    );
  });

  test("ignores a trailing slash on the origin", () => {
    expect(absoluteFileUrl(PATH, "https://zooka-ai.com/")).toBe(
      `https://zooka-ai.com${PATH}`
    );
  });

  test("leaves the path alone when there is no trustworthy origin", () => {
    expect(absoluteFileUrl(PATH, null)).toBe(PATH);
    expect(absoluteFileUrl(PATH, "not a url")).toBe(PATH);
  });

  test("never turns a non-file url into an absolute one", () => {
    expect(
      absoluteFileUrl("https://example.com/x", "https://zooka-ai.com")
    ).toBe("https://example.com/x");
  });
});

describe("sameOriginFileLinks", () => {
  test("drops an invented host in front of a file path", () => {
    expect(
      sameOriginFileLinks(
        "حمّل الملف من https://platform.zoka.ai/api/files/org_one/exports/plan.docx"
      )
    ).toBe("حمّل الملف من /api/files/org_one/exports/plan.docx");
  });

  test("keeps the real origin's path and only the path", () => {
    expect(
      sameOriginFileLinks("https://zooka-ai.com/api/files/org_one/x.pdf")
    ).toBe("/api/files/org_one/x.pdf");
  });

  test("handles a bare host with no scheme", () => {
    expect(sameOriginFileLinks("platform.zoka.ai/api/files/a/b.pdf")).toBe(
      "/api/files/a/b.pdf"
    );
  });

  test("leaves unrelated links and plain text untouched", () => {
    const text =
      "زر zooka-ai.com/pricing ثم https://github.com/ZOOKA-AI/platform";
    expect(sameOriginFileLinks(text)).toBe(text);
  });

  test("sanitizeText applies the same rewrite", () => {
    expect(
      sanitizeText(
        "https://platform.zoka.ai/api/files/o/e/f.pdf <has_function_call>"
      )
    ).toBe("/api/files/o/e/f.pdf ");
  });
});

describe("blobUrlToPath accepts the absolute links tools now return", () => {
  test("maps an absolute same-path link back to the stored path, and refuses query strings", async () => {
    const { blobPathToUrl, blobUrlToPath } = await import("@/lib/blob-path");
    const relative = blobPathToUrl("org-1/exports/file.pdf");
    expect(blobUrlToPath(`https://zooka-ai.com${relative}`)).toBe(
      blobUrlToPath(relative)
    );
    expect(blobUrlToPath(`https://zooka-ai.com${relative}?x=1`)).toBeNull();
    expect(blobUrlToPath("https://zooka-ai.com/not-files/x")).toBeNull();
  });
});
