import { describe, expect, it, vi } from "vitest";
import {
  artifactsPrompt,
  textDocumentWriterPrompt,
  toolRequestsPrompt,
} from "@/lib/ai/prompts";

const { streamTextMock } = vi.hoisted(() => ({
  streamTextMock: vi.fn(),
}));

vi.mock("ai", () => ({
  smoothStream: () => undefined,
  streamText: streamTextMock,
}));
vi.mock("@/lib/ai/providers", () => ({
  getArtifactModel: () => ({ id: "mock-model" }),
}));
// Exercise the writer callback without a database or external model call.
vi.mock("@/lib/artifacts/server", () => ({
  createDocumentHandler: (config: unknown) => config,
}));

import { textDocumentHandler } from "@/artifacts/text/server";

describe("document writer and execution evidence contract", () => {
  it("keeps questions and execution requests out of unsolicited documents", () => {
    expect(artifactsPrompt).not.toContain(
      "When asked to write code, always use artifacts"
    );
    expect(artifactsPrompt).not.toContain(
      "For substantial content (>10 lines)"
    );
    expect(artifactsPrompt).toContain("even if the answer is long");
    expect(artifactsPrompt).toContain("Never reuse a prior document title");
    expect(artifactsPrompt).toContain("not replace the work itself");
  });

  it("distinguishes queued work and predicted output from real execution", () => {
    expect(toolRequestsPrompt).toContain(
      "A queued, pending or approval-gated task is not an execution result"
    );
    expect(toolRequestsPrompt).toContain("Never supply invented stdout");
    expect(toolRequestsPrompt).toContain(
      "distinguish a predicted or calculated answer from observed tool output"
    );
  });

  it("states language and grounding limitations explicitly", () => {
    expect(textDocumentWriterPrompt).toContain("Arabic, not Persian");
    expect(textDocumentWriterPrompt).toContain(
      "no web search, URL reader, code executor"
    );
    expect(textDocumentWriterPrompt).toContain(
      "Never invent tool outputs, DNS errors"
    );
    expect(textDocumentWriterPrompt).toContain(
      "state that it is unverified instead of guessing"
    );
  });

  it.each([
    ["Landing page", "اكتب مستندًا باللغة العربية عن المخبز", "محتوى عربي"],
    [
      "Latest release",
      "Draft an English document; do not guess the latest version",
      "Unverified version",
    ],
  ])(
    "passes the exact request and grounded system prompt to the writer: %s",
    async (title, requestText, output) => {
      streamTextMock.mockClear();
      streamTextMock.mockReturnValue({
        fullStream: (async function* () {
          yield { type: "text-delta", text: output };
        })(),
      });
      const write = vi.fn();
      const signal = new AbortController().signal;
      await textDocumentHandler.onCreateDocument({
        id: "mock-doc",
        title,
        requestText,
        dataStream: { write } as never,
        session: { user: { id: "test-user" }, expires: "" } as never,
        abortSignal: signal,
      });
      expect(streamTextMock).toHaveBeenCalledTimes(1);
      expect(streamTextMock).toHaveBeenCalledWith(
        expect.objectContaining({
          system: textDocumentWriterPrompt,
          prompt: `Document title: ${title}\n\nUser request:\n${requestText}`,
          abortSignal: signal,
          maxRetries: 0,
        })
      );
      expect(write).toHaveBeenCalledWith({
        type: "data-textDelta",
        data: output,
        transient: true,
      });
    }
  );
});
