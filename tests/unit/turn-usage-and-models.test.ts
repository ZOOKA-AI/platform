import { describe, expect, it } from "vitest";

import { unavailableModelIds } from "@/lib/ai/model-availability";
import { chatModels } from "@/lib/ai/models";
import { assistantProducedOutput, classifyTurn } from "@/lib/saas/turn-usage";

const user = { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] };

describe("turn billing", () => {
  it("bills a successful turn", () => {
    const messages = [
      user,
      { id: "a1", role: "assistant", parts: [{ type: "text", text: "OK" }] },
    ];
    expect(classifyTurn({ modelFailed: false, messages })).toBe("billable");
  });

  it("does not bill a failed turn that produced no assistant output", () => {
    const messages = [
      user,
      { id: "a1", role: "assistant", parts: [{ type: "step-start" }] },
    ];
    expect(classifyTurn({ modelFailed: true, messages })).toBe(
      "failed_unbilled"
    );
    expect(classifyTurn({ modelFailed: true, messages: [user] })).toBe(
      "failed_unbilled"
    );
  });

  it("still bills a failed turn that streamed output first (tokens were charged)", () => {
    const messages = [
      user,
      {
        id: "a1",
        role: "assistant",
        parts: [{ type: "text", text: "partial ans" }],
      },
    ];
    expect(classifyTurn({ modelFailed: true, messages })).toBe("billable");
    const tool = [
      user,
      { id: "a1", role: "assistant", parts: [{ type: "tool-webSearch" }] },
    ];
    expect(classifyTurn({ modelFailed: true, messages: tool })).toBe(
      "billable"
    );
  });

  it("ignores assistant messages that existed before this turn", () => {
    const old = {
      id: "a0",
      role: "assistant",
      parts: [{ type: "text", text: "earlier" }],
    };
    expect(assistantProducedOutput([old, user], new Set(["a0"]))).toBe(false);
    expect(
      classifyTurn({
        modelFailed: true,
        messages: [old, user],
        priorIds: new Set(["a0"]),
      })
    ).toBe("failed_unbilled");
  });

  it("whitespace-only text is not output", () => {
    expect(
      assistantProducedOutput([
        { role: "assistant", parts: [{ type: "text", text: "  " }] },
      ])
    ).toBe(false);
  });
});

describe("model availability", () => {
  const ids = chatModels.map((model) => model.id);
  const groq = ids.filter((id) => id.startsWith("groq/"));
  const otherThanGroq = ids.filter((id) => !id.startsWith("groq/"));
  const otherThanGoogle = ids.filter((id) => !id.startsWith("google/"));

  it("reports only Google IDs as servable in direct-Google-only mode", () => {
    const env = { GEMINI_API_KEY: "configured" };
    expect(unavailableModelIds(ids, env)).toEqual(otherThanGoogle);
    expect(
      unavailableModelIds(ids, { ...env, GROQ_API_KEY: "   " })
    ).toEqual(otherThanGoogle);
  });

  it("reports only Groq IDs as servable in Groq-only mode", () => {
    expect(unavailableModelIds(ids, { GROQ_API_KEY: "configured" })).toEqual(
      otherThanGroq
    );
  });

  it("supports both direct providers without listing unavailable gateway models", () => {
    expect(
      unavailableModelIds(ids, {
        GEMINI_API_KEY: "configured",
        GROQ_API_KEY: "configured",
      })
    ).toEqual(otherThanGoogle.filter((id) => !groq.includes(id)));
  });

  it("retains the gateway path when explicitly configured or using OIDC", () => {
    expect(unavailableModelIds(ids, {})).toEqual([]);
    expect(
      unavailableModelIds(ids, {
        AI_GATEWAY_API_KEY: "configured",
        GEMINI_API_KEY: "configured",
        GROQ_API_KEY: "configured",
      })
    ).toEqual([]);
  });

  it("matches provider precedence for a whitespace-only Google key with Groq", () => {
    expect(
      unavailableModelIds(ids, {
        GEMINI_API_KEY: "   ",
        GROQ_API_KEY: "configured",
      })
    ).toEqual(otherThanGroq);
  });
});
