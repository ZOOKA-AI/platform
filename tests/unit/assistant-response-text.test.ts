import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Streamdown } from "streamdown";
import { describe, expect, it } from "vitest";
import { formatCompletedAssistantText } from "@/lib/assistant-response-text";

describe("completed assistant response text", () => {
  it("drops the reported mismatched, empty table without losing adjacent Arabic text", () => {
    const answer = "الخيارات\n\n|||||||\n|---|---|\n\nالخلاصة";
    const html = renderToStaticMarkup(
      createElement(
        Streamdown,
        { mode: "static" },
        formatCompletedAssistantText(answer)
      )
    );

    expect(html).toContain("الخيارات");
    expect(html).toContain("الخلاصة");
    expect(html).not.toContain("|||||||");
    expect(html).not.toContain("|---|---|");
  });

  it("drops an all-empty table with empty body rows and aligned columns", () => {
    expect(
      formatCompletedAssistantText("| | |\r\n|:---|---:|\r\n| | |\r\n")
    ).toBe("");
  });

  it("keeps meaningful tables, including a row without explicit pipes", () => {
    const table = "| Plan | السعر |\n|---|---|\n| ZOOKA | $50 |";
    const bodyOnly = "| | |\n|---|---|\nFirst row";

    expect(formatCompletedAssistantText(table)).toBe(table);
    expect(formatCompletedAssistantText(bodyOnly)).toBe(bodyOnly);
  });

  it("keeps literal pipe syntax in fenced and indented code", () => {
    const code =
      "````markdown\n```\n|||||||\n|---|---|\n````\n\n~~~\n| | |\n|---|---|\n~~~\n\n    |||||||\n    |---|---|";

    expect(formatCompletedAssistantText(code)).toBe(code);
  });

  it("suppresses a repeated adjacent text part without modifying a different part or a standalone answer", () => {
    const answer = "تمت مراجعة الخيارات.\n\n- ZOOKA";

    expect(formatCompletedAssistantText(answer, answer)).toBe("");
    expect(formatCompletedAssistantText(answer, "Previous result")).toBe(
      answer
    );
    expect(formatCompletedAssistantText(answer)).toBe(answer);
    expect(formatCompletedAssistantText(`${answer}\n${answer}`)).toBe(
      `${answer}\n${answer}`
    );
  });
});
