import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/(chat)/api/files/upload/route";
import { MAX_KNOWLEDGE_UPLOAD_BYTES } from "@/lib/uploads";

const mock = vi.hoisted(() => ({
  workspace: vi.fn(),
  save: vi.fn(),
  blob: vi.fn(),
  phase: vi.fn((_scope: unknown, work: () => Promise<unknown>) => work()),
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: mock.workspace,
}));
vi.mock("@/lib/db/knowledge-uploads", () => ({
  saveKnowledgeUpload: mock.save,
  knowledgeUploadUrl: (id: string) => `/api/workspace/knowledge/${id}`,
}));
vi.mock("@/lib/db/tenant-client", () => ({ runInTenantPhase: mock.phase }));
vi.mock("@vercel/blob", () => ({ put: mock.blob }));

function upload(file: File) {
  const data = new FormData();
  data.set("file", file);
  data.set("organizationId", "some-other-workspace");
  data.set("documentId", "some-existing-document");
  return POST(
    new Request("http://localhost/api/files/upload", {
      method: "POST",
      body: data,
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.workspace.mockResolvedValue({
    organizationId: "qa-workspace",
    user: { id: "qa-member" },
  });
  mock.save.mockResolvedValue([]);
});

describe("private workspace knowledge upload", () => {
  it("saves real Arabic Markdown under the authenticated identity and a fresh id", async () => {
    const content = "# تجربة\nتسوية الفاتورة تحتاج يومين.";
    const response = await upload(
      new File([content], "دليل.md", { type: "text/markdown" })
    );
    expect(response.status).toBe(200);
    const saved = await response.json();
    expect(saved.documentId).toMatch(/^[0-9a-f-]{36}$/);
    expect(saved).toMatchObject({
      pathname: "دليل.md",
      contentType: "text/markdown",
      url: `/api/workspace/knowledge/${saved.documentId}`,
    });
    const caller = { organizationId: "qa-workspace", userId: "qa-member" };
    expect(mock.phase).toHaveBeenCalledWith(caller, expect.any(Function));
    expect(mock.save).toHaveBeenCalledWith({
      ...caller,
      id: saved.documentId,
      contentType: "text/markdown",
      title: "دليل.md",
      content,
    });
    expect(mock.blob).not.toHaveBeenCalled();
  });
  it("requires authentication and refuses oversized, binary, malformed UTF-8 and empty documents", async () => {
    for (const [file, status] of [
      [
        new File(["a".repeat(MAX_KNOWLEDGE_UPLOAD_BYTES + 1)], "large.txt"),
        413,
      ],
      [new File([Uint8Array.from([0, 3, 10])], "binary.txt"), 400],
      [new File([Uint8Array.from([0xc3, 0x28])], "bad.md"), 400],
      [new File([" \n "], "empty.txt"), 400],
      [new File(["safe"], "page.html"), 415],
    ] as const) {
      expect((await upload(file)).status).toBe(status);
    }
    mock.workspace.mockResolvedValue(null);
    expect((await upload(new File(["text"], "x.txt"))).status).toBe(401);
    expect(mock.save).not.toHaveBeenCalled();
  });
  it("reports failed storage and keeps real images on the original private Blob path", async () => {
    mock.save.mockRejectedValueOnce(new Error("private diagnostic"));
    const failed = await upload(new File(["text"], "notes.txt"));
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain("private diagnostic");
    mock.blob.mockResolvedValueOnce({
      pathname: "qa-workspace/qa-member/photo.png",
    });
    const picture = await upload(
      new File(
        [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0])],
        "photo.png"
      )
    );
    expect(await picture.json()).toMatchObject({ contentType: "image/png" });
    expect(mock.blob).toHaveBeenCalledOnce();
    expect(mock.save).toHaveBeenCalledOnce();
  });
});
