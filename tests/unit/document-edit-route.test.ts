import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDocumentEditSession,
  documentDownload,
  readDocumentVersions,
  saveDocumentRevision,
} from "@/lib/artifacts/document-save";
import type { Document } from "@/lib/db/schema";

const mocks = vi.hoisted(() => ({
  workspace: {
    user: { id: "55555555-5555-4555-8555-555555555555" },
    organizationId: "44444444-4444-4444-8444-444444444444",
  },
  versions: [] as Document[],
  saveDocument: vi.fn(),
  getDocumentsById: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => mocks.workspace,
}));
vi.mock("@/lib/db/queries", () => ({
  saveDocument: mocks.saveDocument,
  getDocumentsById: mocks.getDocumentsById,
  deleteDocumentsByIdAfterTimestamp: vi.fn(),
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));

import { GET, POST } from "@/app/(chat)/api/document/route";

const ORIGIN = "https://synthetic-document-preview.example";
const ID = "33333333-3333-4333-8333-333333333333";
const BODY =
  "# عنوان المحتوى\n\n- أول\n- ثان\n- ثالث\n- رابع\n\n**بارز** و`كود`";

// The real API handlers and client save/readback protocol run together. Only
// the authenticated session and database boundary are replaced; no provider,
// real account, network request or browser is involved.
const request = vi.fn<typeof fetch>(async (url, options) => {
  const incoming = new Request(new URL(String(url), ORIGIN), options);
  return options?.method === "POST" ? POST(incoming) : GET(incoming);
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.versions = [
    {
      id: ID,
      content: BODY,
      title: "عنوان سابق",
      kind: "text",
      userId: mocks.workspace.user.id,
      organizationId: mocks.workspace.organizationId,
      createdAt: new Date("2026-12-08T09:00:00Z"),
    },
  ];
  mocks.saveDocument.mockImplementation(
    async (input: Omit<Document, "createdAt">) => {
      const row = { ...input, createdAt: new Date("2026-12-08T09:14:00Z") };
      mocks.versions.push(row);
      return [row];
    }
  );
  mocks.getDocumentsById.mockImplementation(async ({ id, organizationId }) =>
    mocks.versions.filter(
      (row) => row.id === id && row.organizationId === organizationId
    )
  );
});

describe("manual document metadata through the existing API", () => {
  it("persists a title-only edit and confirms it from the same preview origin", async () => {
    const saved = await saveDocumentRevision(
      {
        id: ID,
        title: "عنوان البيانات المعدّل",
        kind: "text",
        content: BODY,
      },
      request
    );

    expect(mocks.saveDocument).toHaveBeenCalledWith({
      id: ID,
      title: "عنوان البيانات المعدّل",
      kind: "text",
      content: BODY,
      userId: mocks.workspace.user.id,
      organizationId: mocks.workspace.organizationId,
    });
    expect(saved.document.title).toBe("عنوان البيانات المعدّل");
    expect(saved.versions).toHaveLength(2);
    expect(
      request.mock.calls.every(([url]) =>
        String(url).startsWith("/api/document?")
      )
    ).toBe(true);
    const response = await GET(new Request(`${ORIGIN}/api/document?id=${ID}`));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("reopens the newest saved metadata and exports that revision without AI or storage services", async () => {
    await saveDocumentRevision(
      {
        id: ID,
        title: "النسخة النهائية",
        kind: "text",
        content: BODY,
      },
      request
    );
    const versions = await readDocumentVersions(ID, request);
    const reopened = createDocumentEditSession({ id: ID });
    const latest = versions.at(-1);
    if (!latest) {
      throw new Error("Expected a persisted revision");
    }
    reopened.hydrate(latest);

    const snapshot = reopened.getSnapshot();
    expect(snapshot.status).toBe("idle");
    expect(snapshot.draft?.title).toBe("النسخة النهائية");
    if (!snapshot.draft) {
      throw new Error("Expected the saved draft after reopening");
    }
    const download = documentDownload(snapshot.draft, true);
    expect(download.filename).toBe("النسخة-النهائية.md");
    expect(await download.blob.text()).toBe(BODY);
    expect(mocks.saveDocument).toHaveBeenCalledTimes(1);
  });
});
