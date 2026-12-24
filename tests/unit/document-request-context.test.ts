import type { UIMessageStreamWriter } from "ai";
import type { Session } from "next-auth";
import type { ExpectStatic } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDocument } from "@/lib/ai/tools/create-document";
import type { Document } from "@/lib/db/schema";
import type { ChatMessage } from "@/lib/types";

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  streamObject: vi.fn(),
  save: vi.fn(),
  read: vi.fn(),
  scope: vi.fn(),
  write: vi.fn(),
  log: vi.fn(),
}));

vi.mock("ai", () => ({
  tool: (definition: unknown) => definition,
  smoothStream: () => undefined,
  streamText: mocks.streamText,
  streamObject: mocks.streamObject,
}));
vi.mock("@/lib/ai/providers", () => ({ getArtifactModel: () => "test-model" }));
vi.mock("@/lib/ai/prompts", () => ({
  codePrompt: "code-system",
  sheetPrompt: "sheet-system",
  textDocumentWriterPrompt: "text-system",
  updateDocumentPrompt: () => "update-system",
}));
vi.mock("@/lib/db/queries", () => ({
  saveDocument: mocks.save,
  getDocumentById: mocks.read,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runAfterResponseInTenant: (context: unknown, work: () => Promise<unknown>) =>
    mocks.scope(context, work),
}));
vi.mock("@/lib/utils", () => ({ generateUUID: () => "document-request-test" }));

const title = "QA document";
const requestText =
  "Create a document whose body contains exactly:\nQA-BODY-MARKER-7\nEnd.";
const session = {
  user: { id: "user-a", organizationId: "org-a" },
} as Session;
const dataStream = {
  write: mocks.write,
} as unknown as UIMessageStreamWriter<ChatMessage>;

function textStream(content: string) {
  return {
    fullStream: (async function* () {
      if (content) {
        yield { type: "text-delta", text: content };
      }
    })(),
  };
}

async function executeCreate(
  kind: "text" | "code" | "sheet",
  request?: string
) {
  const documentTool = createDocument({
    session,
    dataStream,
    requestText: request,
  });
  if (!documentTool.execute) {
    throw new Error("missing_create_execute");
  }
  return documentTool.execute(
    { title, kind },
    { toolCallId: "request-context-test", messages: [] }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(mocks.log);
  mocks.streamText.mockImplementation(() => textStream("verified content"));
  mocks.streamObject.mockImplementation(() => ({
    fullStream: (async function* () {
      yield {
        type: "object",
        object: { code: "verified content", csv: "verified content" },
      };
    })(),
  }));
  mocks.scope.mockImplementation(async (_context, work) => work());
  let saved: Document;
  mocks.save.mockImplementation(async (draft) => {
    saved = { ...draft, createdAt: new Date(1000) };
    return [saved];
  });
  mocks.read.mockImplementation(async () => ({
    ...saved,
    content: "verified content",
  }));
});

afterEach(() => vi.restoreAllMocks());

describe("document request context", () => {
  for (const kind of ["text", "code", "sheet"] as const) {
    it(`passes the supplied user body through the tool and handler into the ${kind} prompt`, async () => {
      const result = await executeCreate(kind, requestText);
      const generate = kind === "text" ? mocks.streamText : mocks.streamObject;
      expect(generate).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: `Document title: ${title}\n\nUser request:\n${requestText}`,
        })
      );
      expect(result).toMatchObject({ persisted: true });
      expect(mocks.save).toHaveBeenCalledTimes(1);
      expect(mocks.log).not.toHaveBeenCalled();
    });

    for (const request of [undefined, " \n\t"]) {
      it(`keeps the title-only ${kind} prompt when request context is ${request === undefined ? "absent" : "blank"}`, async () => {
        const result = await executeCreate(kind, request);
        const generate =
          kind === "text" ? mocks.streamText : mocks.streamObject;
        expect(generate).toHaveBeenCalledWith(
          expect.objectContaining({ prompt: title })
        );
        expect(result).toMatchObject({ persisted: true });
      });
    }
  }
});

function expectDiagnostic(expect: ExpectStatic, stage: string, code: string) {
  expect(mocks.log).toHaveBeenCalledTimes(1);
  expect(mocks.log).toHaveBeenCalledWith("document_operation_failed", {
    operation: "create",
    kind: "text",
    stage,
    code,
  });
  const logged = JSON.stringify(mocks.log.mock.calls);
  expect(logged).not.toContain("private diagnostic sentinel");
  expect(logged).not.toContain(requestText);
  expect(logged).not.toContain(title);
  expect(logged).not.toContain("user-a");
  expect(logged).not.toContain("org-a");
}

describe("bounded document failure diagnostics", () => {
  it("identifies generation failure without exposing the provider error", async () => {
    mocks.streamText.mockImplementation(() => ({
      fullStream: (async function* () {
        yield {
          type: "error",
          error: new Error("private diagnostic sentinel"),
        };
      })(),
    }));
    const result = await executeCreate("text", requestText);
    expect(result).toMatchObject({ state: "NOT_VERIFIED" });
    expectDiagnostic(expect, "generation", "generation_failed");
    expect(mocks.save).not.toHaveBeenCalled();
  });

  for (const [content, code] of [
    ["", "document_empty"],
    ["[Insert Date]", "document_unfilled_template"],
  ]) {
    it(`identifies content validation failure: ${code}`, async () => {
      mocks.streamText.mockImplementation(() => textStream(content));
      const result = await executeCreate("text", requestText);
      expect(result).toMatchObject({ state: "NOT_VERIFIED" });
      expectDiagnostic(expect, "content_validation", code);
      expect(mocks.save).not.toHaveBeenCalled();
    });
  }

  it("identifies a failed save without exposing a database error", async () => {
    mocks.save.mockRejectedValue(new Error("private diagnostic sentinel"));
    const result = await executeCreate("text", requestText);
    expect(result).toMatchObject({ state: "NOT_VERIFIED" });
    expectDiagnostic(expect, "save", "save_failed");
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("identifies a failed readback without exposing a database error", async () => {
    mocks.read.mockRejectedValue(new Error("private diagnostic sentinel"));
    const result = await executeCreate("text", requestText);
    expect(result).toMatchObject({ state: "NOT_VERIFIED" });
    expectDiagnostic(expect, "readback", "readback_failed");
  });

  it("identifies an unverified readback without logging stored content", async () => {
    mocks.read.mockResolvedValue({ content: "private diagnostic sentinel" });
    const result = await executeCreate("text", requestText);
    expect(result).toMatchObject({ state: "NOT_VERIFIED" });
    expectDiagnostic(expect, "readback", "document_readback_unverified");
  });

  it("identifies transaction failure after readback without claiming persistence", async () => {
    mocks.scope.mockImplementation(async (_context, work) => {
      await work();
      throw new Error("private diagnostic sentinel");
    });
    const result = await executeCreate("text", requestText);
    expect(result).toMatchObject({ state: "NOT_VERIFIED" });
    expectDiagnostic(
      expect,
      "persistence_transaction",
      "persistence_transaction_failed"
    );
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledTimes(1);
  });
});
