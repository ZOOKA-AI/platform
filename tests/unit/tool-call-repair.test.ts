import { InvalidToolInputError } from "ai";
import { describe, expect, it } from "vitest";
import {
  repairToolCallInput,
  repairToolInputText,
} from "@/lib/ai/tool-call-repair";

const call = (input: string) => ({
  type: "tool-call" as const,
  toolCallId: "c1",
  toolName: "searchWeb",
  input,
});
const invalid = (input: string) =>
  new InvalidToolInputError({
    toolName: "searchWeb",
    toolInput: input,
    cause: new Error("bad"),
  });

describe("a malformed tool input is repaired once instead of failing the reply", () => {
  it("fixes fences, trailing commas, double encoding and null optionals", () => {
    expect(repairToolInputText('```json\n{"query":"zooka",}\n```')).toBe(
      '{"query":"zooka"}'
    );
    expect(repairToolInputText(JSON.stringify('{"query":"x"}'))).toBe(
      '{"query":"x"}'
    );
    expect(repairToolInputText('{"query":"x","limit":null}')).toBe(
      '{"query":"x"}'
    );
    expect(repairToolInputText("")).toBe("{}");
    expect(repairToolInputText("not json at all")).toBeNull();
  });

  it("returns a repaired call only for invalid input, and null when nothing can be fixed", async () => {
    const repaired = await repairToolCallInput({
      toolCall: call('{"query":"x",}'),
      error: invalid('{"query":"x",}'),
    });
    expect(repaired?.input).toBe('{"query":"x"}');
    expect(
      await repairToolCallInput({
        toolCall: call("garbage"),
        error: invalid("garbage"),
      })
    ).toBeNull();
    expect(
      await repairToolCallInput({
        toolCall: call('{"query":"x",}'),
        error: new Error("other"),
      })
    ).toBeNull();
  });
});
