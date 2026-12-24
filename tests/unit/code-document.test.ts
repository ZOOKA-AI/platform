import { beforeEach, expect, it, vi } from "vitest";
import { postRequestBodySchema } from "@/app/(chat)/api/chat/schema";
import { confirmCodeDocument, messageWithCode } from "@/lib/chat/code-document";
import { prepareCodeImport } from "@/lib/chat/code-import";
import {
  codeRevisionInfo,
  codeRevisionTitle,
  verifiedCodeRevision,
} from "@/lib/chat/code-revision";
import { codeScopeHeaders, importScopeStatus } from "@/lib/chat/code-scope";

const db = vi.hoisted(() => ({
  user: { id: "55555555-5555-4555-8555-555555555555" },
  organizationId: "44444444-4444-4444-8444-444444444444",
  saveDocument: vi.fn(),
  getDocumentById: vi.fn(),
  getDocumentsById: vi.fn(),
}));
vi.mock("@/lib/db/queries", () => ({
  ...db,

  deleteDocumentsByIdAfterTimestamp: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: async () => db,
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));

import { GET, POST } from "@/app/(chat)/api/document/route";

const scope = { userId: db.user.id, organizationId: db.organizationId };
const id = "33333333-3333-4333-8333-333333333333";
const source = prepareCodeImport(
  "نسخة.ts",
  `${"// سطر برمجي\r\n".repeat(1200)}// نهاية`
);
const api: typeof fetch = (url, init) => {
  const req = new Request(
    new URL(String(url), "https://code.example.invalid"),
    init
  );
  return init?.method === "POST" ? POST(req) : GET(req);
};
beforeEach(() => {
  vi.clearAllMocks();
  db.getDocumentById.mockResolvedValue(null);
  db.getDocumentsById.mockResolvedValue([]);
  db.saveDocument.mockImplementation((input) => {
    const rows = [{ ...input, createdAt: new Date("2026-12-20T00:00:00Z") }];
    db.getDocumentById.mockResolvedValue(rows[0]);
    db.getDocumentsById.mockResolvedValue(rows);
    return rows;
  });
});
it("verifies one private copy, reads by stable id after a lost acknowledgement, and downloads all bytes", async () => {
  const lost: typeof fetch = async (url, init) => {
    const response = await api(url, init);
    if (init?.method === "POST") {
      throw new Error("lost acknowledgement");
    }
    return response;
  };
  expect(await confirmCodeDocument(scope, id, source, false, lost)).toBe(id);
  expect(await confirmCodeDocument(scope, id, source, true, api)).toBe(id);
  expect(db.saveDocument).toHaveBeenCalledExactlyOnceWith(
    {
      ...scope,
      id,
      content: source.content,
      title: await codeRevisionTitle(source.name, source.content, "file"),
      kind: "text",
    },
    null
  );
  expect(db.getDocumentsById).toHaveBeenCalledWith({ ...scope, id });
  const download = await api(`/api/document?id=${id}&download=1`);
  expect(download.headers.get("content-type")).toMatch(/^text\/plain/);
  expect(new Uint8Array(await download.arrayBuffer())).toEqual(
    new TextEncoder().encode(source.content)
  );
});
it.each([
  { ...scope, organizationId: id },
  { ...scope, userId: id },
])(
  "stops a stale account or workspace before any document access",
  async (changed) => {
    await expect(
      confirmCodeDocument(changed, id, source, false, api)
    ).rejects.toThrow();
    expect(db.saveDocument).not.toHaveBeenCalled();
    expect(db.getDocumentsById).not.toHaveBeenCalled();
  }
);
it("checks both scope hints, while preserving regular traffic", () => {
  const status = (headers: Record<string, string>) =>
    importScopeStatus(
      new Request("https://code.example.invalid", { headers }),
      db
    );
  expect(status({})).toBe("ordinary");
  expect(
    importScopeStatus(
      new Request("https://code.example.invalid", {
        headers: codeScopeHeaders(scope),
      }),
      { user: { ...db.user, type: "guest" }, organizationId: db.organizationId }
    )
  ).toBe("mismatch");
  expect(status(codeScopeHeaders(scope))).toBe("match");
  expect(status({ "x-zooka-document-author": scope.userId })).toBe("mismatch");
  expect(status(codeScopeHeaders({ ...scope, organizationId: id }))).toBe(
    "mismatch"
  );
});
it("rejects stale or incomplete save acknowledgements and never repeats a POST on check", async () => {
  for (const change of [
    { organizationId: id },
    { userId: id },
    { content: source.chunks[0] },
  ]) {
    db.getDocumentsById.mockResolvedValue([
      {
        ...scope,
        id,
        content: source.content,
        title: await codeRevisionTitle(source.name, source.content, "file"),
        kind: "text",
        createdAt: new Date(),
        ...change,
      },
    ]);
    await expect(
      confirmCodeDocument(scope, id, source, true, api)
    ).rejects.toThrow();
  }
  expect(db.saveDocument).not.toHaveBeenCalled();
});
it("sends only the selected excerpt, and refuses to truncate an over-budget prompt", () => {
  const prompt = "راجع الجزء الأول";
  const text = messageWithCode(prompt, source, 0);
  expect(text).toContain(source.chunks[0]);
  expect(text).not.toContain("// نهاية");
  expect(messageWithCode("أ".repeat(8000), source, 0)).toBeNull();
  expect(
    postRequestBodySchema.safeParse({
      id,
      message: { id, role: "user", parts: [{ type: "text", text }] },
      selectedChatModel: "gpt-4.1",
      selectedVisibilityType: "private",
    }).success
  ).toBe(true);
});

it("retains origin and digest across edit and rejects a stale update", async () => {
  await confirmCodeDocument(scope, id, source, false, api, "paste");
  const original = db.saveDocument.mock.calls[0][0];
  const info = await verifiedCodeRevision(original.title, original.content);
  expect(info?.origin).toBe("paste");
  expect(info?.digest).toHaveLength(64);
  const edit = prepareCodeImport(source.name, "// revised");
  await confirmCodeDocument(scope, id, edit, false, api, "edit", info?.digest);
  const result = db.saveDocument.mock.calls[1][0];
  expect(result.id).toBe(id);
  expect(codeRevisionInfo(result.title)?.origin).toBe("edit");
  expect(await verifiedCodeRevision(result.title, source.content)).toBeNull();
  await expect(
    confirmCodeDocument(scope, id, source, false, api, "edit", info?.digest)
  ).rejects.toThrow();
  expect(db.saveDocument).toHaveBeenCalledTimes(2);
});
it("preserves full length names within the existing library limit", async () => {
  const name = `${"x".repeat(117)}.ts`;
  const title = await codeRevisionTitle(name, "const a=1", "paste");
  expect(title.length).toBeLessThanOrEqual(200);
  expect(codeRevisionInfo(title)?.name).toBe(name);
  expect(await verifiedCodeRevision(title, "changed")).toBeNull();
  expect(codeRevisionInfo("regular document")).toBeNull();
});
it("checks the source title and bytes before accepting any scoped write", async () => {
  const title = await codeRevisionTitle(source.name, source.content, "file");
  const response = await api(`/api/document?id=${id}`, {
    method: "POST",
    headers: codeScopeHeaders(scope),
    body: JSON.stringify({ kind: "text", content: "different", title }),
  });
  expect(response.status).toBe(400);
  expect(db.saveDocument).not.toHaveBeenCalled();
});

it("reports a conflict if the base changes while the request waits for the document lock", async () => {
  const title = await codeRevisionTitle(source.name, source.content, "file");
  db.saveDocument.mockResolvedValueOnce([]);
  const response = await api(`/api/document?id=${id}`, {
    method: "POST",
    headers: codeScopeHeaders(scope),
    body: JSON.stringify({ kind: "text", title, content: source.content }),
  });
  expect(response.status).toBe(409);
  expect(db.saveDocument).toHaveBeenCalledWith(
    expect.objectContaining({ id, title }),
    null
  );
});
