import type { LanguageModelV3Prompt } from "@ai-sdk/provider";
import { convertToModelMessages, streamText, type UIMessage } from "ai";
import { afterEach, expect, test, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

test.each(["120b", "20b"])(
  "direct GPT-OSS %s sends plain text once",
  async (size) => {
    const sent: { messages: { content: unknown }[] }[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      if (JSON.parse(String(init.body)).stream) {
        return new Response("data: [DONE]\n\n", {
          headers: { "content-type": "text/event-stream" },
        });
      }
      return Response.json({
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "ok" },
            finish_reason: "stop",
          },
        ],
      });
    });
    vi.stubEnv("GROQ_API_KEY", "offline-fixture");
    for (const name of [
      "PLAYWRIGHT",
      "CI_PLAYWRIGHT",
      "PLAYWRIGHT_TEST_BASE_URL",
    ]) {
      vi.stubEnv(name, "");
    }
    const { getLanguageModel } = await import("../../lib/ai/providers");
    const id = `groq/gpt-oss-${size}`;
    const model = getLanguageModel(id, { admittedModels: [id] });
    const prompt: LanguageModelV3Prompt = [
      { role: "system", content: "test" },
      ...Array.from({ length: 140 }, (_, i) => ({
        role: i % 2 ? ("assistant" as const) : ("user" as const),
        content: [{ type: "text" as const, text: String(i) }],
      })),
      {
        role: "user",
        content: [
          { type: "text", text: "مرحباً\n" },
          { type: "text", text: " ZOOKA" },
        ],
      },
    ];
    const before = structuredClone(prompt);
    await model.doGenerate({ prompt });
    expect(sent).toHaveLength(1);
    expect(sent[0].messages[141].content).toEqual("مرحباً\n ZOOKA");
    const result = await model.doStream({ prompt });
    await result.stream.pipeTo(new WritableStream());
    expect(sent).toHaveLength(2);
    expect(sent[1].messages[141].content).toEqual("مرحباً\n ZOOKA");
    expect(prompt).toEqual(before);
    await model.doGenerate({
      prompt: [
        {
          role: "user",
          content: [
            { type: "text", text: "image" },
            { type: "file", mediaType: "image/png", data: new Uint8Array([1]) },
          ],
        },
      ],
    });
    expect(sent).toHaveLength(3);
    expect(sent[2].messages[0].content).toMatchObject([
      { type: "text" },
      { type: "image_url" },
    ]);
    await model.doGenerate({ prompt: [{ role: "user", content: [] }] });
    expect(sent[3].messages[0].content).toBe("");
    const qwen = getLanguageModel("groq/qwen3-27b");
    await qwen.doGenerate({ prompt });
    expect(sent[4].messages[141].content).toEqual(prompt[141].content);
    expect(sent).toHaveLength(5);
    const history: UIMessage[] = [
      {
        role: "user",
        id: "a",
        parts: [
          { type: "text", text: "سجل " },
          { type: "text", text: "عربي" },
        ],
      },
      {
        role: "assistant",
        id: "b",
        parts: [
          {
            type: "dynamic-tool",
            toolCallId: "paired",
            toolName: "read",
            state: "output-available",
            input: {},
            output: "done",
          },
        ],
      },
      { role: "user", id: "c", parts: [{ type: "text", text: "continue" }] },
    ];
    const prior = structuredClone(history);
    const stream = streamText({
      model,
      messages: await convertToModelMessages(history),
      maxRetries: 0,
    });
    await stream.consumeStream();
    expect(sent).toHaveLength(6);
    expect(sent[5]).toMatchObject({
      model: `openai/gpt-oss-${size}`,
      messages: [
        { role: "user", content: "سجل عربي" },
        { role: "assistant", tool_calls: [{ id: "paired" }] },
        { role: "tool", tool_call_id: "paired" },
        { role: "user", content: "continue" },
      ],
    });
    expect(history).toEqual(prior);
  }
);
