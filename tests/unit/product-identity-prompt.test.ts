import { describe, expect, test } from "vitest";
import { regularPrompt, systemPrompt } from "@/lib/ai/prompts";

/**
 * F3 from the owner's real-user pass: the assistant described ZOOKA-AI as "a platform for Gulf
 * companies … manufacturing designs". The prompt had no product description at all, so the model
 * filled the gap. These tests keep an accurate description in the prompt and keep it honest.
 */
describe("product identity in the system prompt", () => {
  test("describes the product in the owner's terms", () => {
    expect(regularPrompt).toContain("ZOOKA-AI");
    expect(regularPrompt).toMatch(/AI workspace for service businesses/i);
    expect(regularPrompt).toContain("zooka-ai.com");
  });

  test("names what it is not, so the model stops inventing a category", () => {
    expect(regularPrompt).toMatch(/not a design or manufacturing tool/i);
    expect(regularPrompt).toMatch(/not a marketplace/i);
  });

  test("forbids invented customers, revenue and certifications", () => {
    expect(regularPrompt).toMatch(/Do not claim customers, revenue, certifications/i);
  });

  test("requests direct authorized execution and truthful concise status", () => {
    expect(regularPrompt).toContain("appropriate available direct tool now");
    expect(regularPrompt).toContain("single next action or blocker");
    expect(regularPrompt).toContain("A chat message is not an approval record");
    expect(regularPrompt).toContain("never pasted raw credentials");
  });

  test("the identity travels with every system prompt, reasoning models included", () => {
    const hints = { latitude: "25.2", longitude: "55.3", city: "Dubai", country: "AE" };
    for (const model of ["openai/gpt-4.1-mini", "xai/grok-code-fast-1-thinking"]) {
      const prompt = systemPrompt({ selectedChatModel: model, requestHints: hints });
      expect(prompt).toContain("AI workspace for service businesses");
    }
  });
});
