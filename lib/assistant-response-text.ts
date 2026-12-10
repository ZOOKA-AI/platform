const EMPTY_TABLE_ROW = /^ {0,3}\|[| \t]*\|[ \t]*\r?$/;
const TABLE_DIVIDER = /^ {0,3}\|(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*\r?$/;
const CODE_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export function formatCompletedAssistantText(
  text: string,
  previousText?: string
) {
  if (text === previousText) {
    return "";
  }
  if (!text.includes("|")) {
    return text;
  }

  const lines = text.split("\n");
  const visibleLines: string[] = [];
  let openFence: string | undefined;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const fence = CODE_FENCE.exec(line.trimEnd());
    if (openFence) {
      if (
        fence &&
        fence[1][0] === openFence[0] &&
        fence[1].length >= openFence.length &&
        !fence[2]
      ) {
        openFence = undefined;
      }
    } else if (fence && (fence[1][0] === "~" || !fence[2].includes("`"))) {
      openFence = fence[1];
    } else if (
      EMPTY_TABLE_ROW.test(line) &&
      TABLE_DIVIDER.test(lines[index + 1] ?? "")
    ) {
      let end = index + 2;
      while (EMPTY_TABLE_ROW.test(lines[end] ?? "")) {
        end++;
      }

      // A non-blank line can be a GFM table cell even without any pipes.
      if (!lines[end]?.trim()) {
        index = end - 1;
        continue;
      }
    }
    visibleLines.push(line);
  }

  return visibleLines.join("\n");
}
