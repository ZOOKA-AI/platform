import { beforeEach, expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({
  saveDocument: vi.fn(),
  getDocumentById: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => db);
vi.mock("@/lib/db/tenant-client", () => ({
  runAfterResponseInTenant: (
    _context: unknown,
    work: () => Promise<unknown>
  ) => work(),
}));
vi.mock("@/artifacts/code/server", () => ({ codeDocumentHandler: {} }));
vi.mock("@/artifacts/sheet/server", () => ({ sheetDocumentHandler: {} }));
vi.mock("@/artifacts/text/server", () => ({ textDocumentHandler: {} }));
import { createDocumentHandler } from "@/lib/artifacts/server";
import type { CreateDocumentCallbackProps } from "@/lib/artifacts/server";
const args = {
  id: "doc-a",
  title: "تقرير",
  session: { user: { id: "user-a", organizationId: "org-a" } },
  dataStream: { write: vi.fn() },
  abortSignal: new AbortController().signal,
} as unknown as CreateDocumentCallbackProps;
beforeEach(() => vi.resetAllMocks());
it("does not save empty generated content or claim it was verified", async () => {
  const handler = createDocumentHandler({
    kind: "text",
    onCreateDocument: async () => "  ",
    onUpdateDocument: async () => "",
  });
  await expect(handler.onCreateDocument(args)).rejects.toThrow(
    "document_empty"
  );
  expect(db.saveDocument).not.toHaveBeenCalled();
});
it("writes once then reads back within the same workspace", async () => {
  const handler = createDocumentHandler({
    kind: "text",
    onCreateDocument: async () => "محتوى",
    onUpdateDocument: async () => "محتوى",
  });
  db.saveDocument.mockResolvedValue([]);
  db.getDocumentById.mockResolvedValue({ content: "محتوى" });
  await handler.onCreateDocument(args);
  expect(db.saveDocument).toHaveBeenCalledTimes(1);
  expect(db.saveDocument).toHaveBeenCalledWith(
    expect.objectContaining({
      organizationId: "org-a",
      userId: "user-a",
      content: "محتوى",
    })
  );
  expect(db.getDocumentById).toHaveBeenCalledWith({
    id: "doc-a",
    organizationId: "org-a",
  });
});
it("surfaces a failed write without retrying generation", async () => {
  const generate = vi.fn(async () => "draft");
  db.saveDocument.mockRejectedValue(new Error("database unavailable"));
  const handler = createDocumentHandler({
    kind: "text",
    onCreateDocument: generate,
    onUpdateDocument: generate,
  });
  await expect(handler.onCreateDocument(args)).rejects.toThrow(
    "database unavailable"
  );
  expect(generate).toHaveBeenCalledTimes(1);
  expect(db.getDocumentById).not.toHaveBeenCalled();
});
it("does not report a title-only readback as completion", async () => {
  db.saveDocument.mockResolvedValue([]);
  db.getDocumentById.mockResolvedValue({ content: "" });
  const handler = createDocumentHandler({
    kind: "text",
    onCreateDocument: async () => "draft",
    onUpdateDocument: async () => "",
  });
  await expect(handler.onCreateDocument(args)).rejects.toThrow(
    "document_readback_unverified"
  );
});
