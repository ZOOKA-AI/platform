import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  saveDocument: vi.fn(),
  getDocumentById: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => db);
vi.mock("@/lib/db/tenant-client", () => ({
  runAfterResponseInTenant: (_context: unknown, work: () => Promise<unknown>) =>
    work(),
}));
vi.mock("@/artifacts/code/server", () => ({ codeDocumentHandler: {} }));
vi.mock("@/artifacts/sheet/server", () => ({ sheetDocumentHandler: {} }));
vi.mock("@/artifacts/text/server", () => ({ textDocumentHandler: {} }));

import type { CreateDocumentCallbackProps } from "@/lib/artifacts/server";
import { createDocumentHandler } from "@/lib/artifacts/server";
import type { Document } from "@/lib/db/schema";

const args = {
  id: "doc-a",
  title: "تقرير",
  session: { user: { id: "user-a", organizationId: "org-a" } },
  dataStream: { write: vi.fn() },
  abortSignal: new AbortController().signal,
} as unknown as CreateDocumentCallbackProps;
const revision: Document = {
  id: args.id,
  title: args.title,
  kind: "text",
  userId: "user-a",
  organizationId: "org-a",
  content: "محتوى",
  createdAt: new Date(2000),
};
const edit = {
  ...args,
  description: "Update the text",
  document: { ...revision, content: "old", createdAt: new Date(1000) },
};
const handler = createDocumentHandler({
  kind: "text",
  onCreateDocument: async () => "محتوى",
  onUpdateDocument: async () => "محتوى",
});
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
  db.saveDocument.mockResolvedValue([revision]);
  db.getDocumentById.mockResolvedValue({
    ...revision,
    createdAt: new Date(2000),
  });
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
  db.saveDocument.mockResolvedValue([{ ...revision, content: "draft" }]);
  db.getDocumentById.mockResolvedValue({ ...revision, content: "" });
  const handler = createDocumentHandler({
    kind: "text",
    onCreateDocument: async () => "draft",
    onUpdateDocument: async () => "",
  });
  await expect(handler.onCreateDocument(args)).rejects.toThrow(
    "document_readback_unverified"
  );
});

it.each([
  { id: "other" },
  { title: "different" },
  { kind: "code" },
  { userId: "other" },
  { organizationId: "other" },
  { createdAt: new Date(1999) },
  { createdAt: new Date(2001) },
  { createdAt: undefined },
])("rejects matching text on the wrong row %o", async (change) => {
  const wrong = { ...revision, ...change };
  db.saveDocument.mockResolvedValue([revision]);
  db.getDocumentById.mockResolvedValue(wrong);
  await expect(handler.onCreateDocument(args)).rejects.toThrow(
    "document_readback_unverified"
  );
  db.saveDocument.mockResolvedValue([wrong]);
  db.getDocumentById.mockResolvedValue(revision);
  await expect(handler.onUpdateDocument(edit)).rejects.toThrow(
    "document_readback_unverified"
  );
});

it("requires a single row returned by the insert and a newer edit", async () => {
  db.getDocumentById.mockResolvedValue(revision);
  for (const receipt of [[], [revision, revision]]) {
    db.saveDocument.mockResolvedValue(receipt);
    await expect(handler.onCreateDocument(args)).rejects.toThrow(
      "document_readback_unverified"
    );
  }
  db.saveDocument.mockResolvedValue([revision]);
  await expect(
    handler.onUpdateDocument({
      ...edit,
      document: { ...edit.document, createdAt: revision.createdAt },
    })
  ).rejects.toThrow("document_readback_unverified");
});

it("does not insert an unchanged revision", async () => {
  await expect(
    handler.onUpdateDocument({ ...edit, document: revision })
  ).rejects.toThrow("document_unchanged");
  expect(db.saveDocument).not.toHaveBeenCalled();
  expect(db.getDocumentById).not.toHaveBeenCalled();
});

it("rejects a document outside the handler's scope before generation", async () => {
  const generate = vi.fn(async () => "draft");
  const guarded = createDocumentHandler({
    kind: "text",
    onCreateDocument: generate,
    onUpdateDocument: generate,
  });
  for (const change of [
    { userId: "other" },
    { organizationId: "other" },
    { kind: "code" as const },
  ]) {
    await expect(
      guarded.onUpdateDocument({
        ...edit,
        document: { ...edit.document, ...change },
      })
    ).rejects.toThrow("document_not_found");
  }
  expect(generate).not.toHaveBeenCalled();
  expect(db.saveDocument).not.toHaveBeenCalled();
});
