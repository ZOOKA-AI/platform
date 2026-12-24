import { beforeEach, describe, expect, test, vi } from "vitest";

const get = vi.fn();
const getWorkspaceContext = vi.fn();

vi.mock("@vercel/blob", () => ({ get: (...args: unknown[]) => get(...args) }));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: () => getWorkspaceContext(),
}));

const { GET } = await import("@/app/(chat)/api/files/[...pathname]/route");

const ORG = "org-1";
// Next hands the route decoded segments, so the fixture carries the real name.
const DOCX = "org-1/exports/1700000000000-خطة-تسويق.docx";

// Next splits a catch-all into one entry per path piece.
function call(segments: string[]) {
  return GET(new Request("https://zooka-ai.com/api/files/x"), {
    params: Promise.resolve({ pathname: segments }),
  });
}
const pieces = (pathname: string) => pathname.split("/");

const stream = () => new ReadableStream({ start: (c) => c.close() });

beforeEach(() => {
  get.mockReset();
  getWorkspaceContext.mockReset();
  getWorkspaceContext.mockResolvedValue({ organizationId: ORG });
  get.mockResolvedValue({
    statusCode: 200,
    stream: stream(),
    blob: { contentType: undefined, etag: "abc", size: 1234 },
  });
});

describe("GET /api/files/[...pathname]", () => {
  test("401 without a session", async () => {
    getWorkspaceContext.mockResolvedValue(null);
    const response = await call(pieces(DOCX));
    expect(response.status).toBe(401);
    expect(get).not.toHaveBeenCalled();
  });

  test("404 for another workspace's file", async () => {
    const response = await call(pieces(DOCX.replace("org-1", "org-2")));
    expect(response.status).toBe(404);
    expect(get).not.toHaveBeenCalled();
  });

  test("404 for a traversal attempt", async () => {
    const response = await call(["org-1", "..", "org-2", "secret.docx"]);
    expect(response.status).toBe(404);
    expect(get).not.toHaveBeenCalled();
  });

  test("downloads with a real content type when the blob has none", async () => {
    const response = await call(pieces(DOCX));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    expect(response.headers.get("Content-Length")).toBe("1234");
    expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  test("sends an attachment disposition with the Arabic name encoded", async () => {
    const response = await call(pieces(DOCX));
    const disposition = response.headers.get("Content-Disposition") ?? "";
    expect(disposition.startsWith("attachment;")).toBe(true);
    expect(disposition).toContain("filename*=UTF-8''");
    expect(disposition).toContain("%D8%AE%D8%B7%D8%A9");
    expect(disposition).toContain("attachment");
  });

  test("keeps the blob content type when it is present", async () => {
    get.mockResolvedValue({
      statusCode: 200,
      stream: stream(),
      blob: { contentType: "application/pdf", etag: "e", size: 10 },
    });
    const response = await call(pieces("org-1/exports/report.pdf"));
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
  });

  test("passes a 304 through without a body", async () => {
    get.mockResolvedValue({
      statusCode: 304,
      stream: stream(),
      blob: { etag: "e" },
    });
    const response = await call(pieces(DOCX));
    expect(response.status).toBe(304);
  });

  test("404 when the blob is missing", async () => {
    get.mockResolvedValue(null);
    const response = await call(pieces(DOCX));
    expect(response.status).toBe(404);
  });
});

describe("GET /api/files with an encoded Arabic pathname", () => {
  const ENCODED =
    "org-1/exports/1700000000000-%D8%AE%D8%B7%D8%A9-%D8%AA%D8%B3%D9%88%D9%8A%D9%82.docx";

  test("downloads it and restores the real Arabic filename", async () => {
    const response = await call(pieces(ENCODED));
    expect(response.status).toBe(200);
    const disposition = response.headers.get("content-disposition") ?? "";
    expect(disposition).toContain("attachment;");
    expect(disposition).toContain(
      `filename*=UTF-8''${encodeURIComponent("1700000000000-خطة-تسويق.docx")}`
    );
    expect(get).toHaveBeenCalledWith(
      ENCODED,
      expect.objectContaining({ access: "private" })
    );
  });

  test("an encoded traversal is still a 404", async () => {
    const response = await call(pieces("org-1/exports/%2E%2E%2Fsecret.docx"));
    expect(response.status).toBe(404);
    expect(get).not.toHaveBeenCalled();
  });
});
