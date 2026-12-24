import { beforeEach, expect, it, vi } from "vitest";
import { requireTestMethod } from "./require-test-fixture";

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  write: vi.fn(),
  read: vi.fn(),
}));
vi.mock("@/lib/artifacts/server", () => ({
  artifactKinds: ["text", "code", "sheet"],
  documentHandlersByArtifactKind: [
    { kind: "text", onCreateDocument: mocks.generate },
  ],
}));
vi.mock("@/lib/utils", () => ({ generateUUID: () => "doc-a" }));

import type { UIMessageStreamWriter } from "ai";
import type { Session } from "next-auth";
import { createDocument } from "@/lib/ai/tools/create-document";
import type { ChatMessage } from "@/lib/types";

const session = { user: { id: "user-a", organizationId: "org-a" } } as Session;
const stream = {
  write: mocks.write,
} as unknown as UIMessageStreamWriter<ChatMessage>;
beforeEach(() => vi.resetAllMocks());
it("blocks a repair request before stream writes and generation", async () => {
  const tool = createDocument({
    session,
    dataStream: stream,
    requestText: "صلح المنصة وانشر الإصلاح",
  });
  const result = await requireTestMethod(tool, "execute")(
    { title: "Full recovery report", kind: "text" },
    { toolCallId: "call-a", messages: [] }
  );
  expect(result).toMatchObject({
    state: "BLOCKED",
    error: "document_not_requested",
  });
  expect(mocks.generate).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
});
it("returns an explicit failure and ends streaming after a generator error", async () => {
  mocks.generate.mockRejectedValue(
    new Error("provider failure with private details")
  );
  const tool = createDocument({
    session,
    dataStream: stream,
    requestText: "اكتب تقرير",
  });
  const result = await requireTestMethod(tool, "execute")(
    { title: "تقرير", kind: "text" },
    { toolCallId: "call-a", messages: [] }
  );
  expect(result).toMatchObject({ state: "NOT_VERIFIED" });
  expect(JSON.stringify(result)).not.toContain("private details");
  expect(mocks.write).toHaveBeenLastCalledWith({
    type: "data-finish",
    data: null,
    transient: true,
  });
});
it("replays the same tool call without a second generator invocation", async () => {
  mocks.generate.mockResolvedValue(undefined);
  const tool = createDocument({
    session,
    dataStream: stream,
    requestText: "اكتب تقرير",
  });
  const args = { title: "تقرير", kind: "text" as const };
  await Promise.all([
    requireTestMethod(tool, "execute")(args, {
      toolCallId: "call-a",
      messages: [],
    }),
    requireTestMethod(tool, "execute")(args, {
      toolCallId: "call-a",
      messages: [],
    }),
  ]);
  expect(mocks.generate).toHaveBeenCalledTimes(1);
});
