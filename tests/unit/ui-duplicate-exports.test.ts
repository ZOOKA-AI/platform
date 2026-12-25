import { describe, expect, it } from "vitest";
import { Loader as AILoader } from "@/components/ai-elements/loader";
import {
  Suggestion as AISuggestion,
  Suggestions as AISuggestions,
} from "@/components/ai-elements/suggestion";
import { Loader } from "@/components/elements/loader";
import { Suggestion, Suggestions } from "@/components/elements/suggestion";

describe("shared UI compatibility entries", () => {
  it("uses one loader implementation across both paths", () => {
    expect(AILoader).toBe(Loader);
  });

  it("uses one suggestion implementation across both paths", () => {
    expect(AISuggestion).toBe(Suggestion);
    expect(AISuggestions).toBe(Suggestions);
  });
});
