import { ArabicShaper } from "arabic-persian-reshaper";
import bidiFactory from "bidi-js";

const bidi = bidiFactory();

/** Arabic letters with their presentation forms (U+FE70..U+FEFF). */
const ARABIC_LETTER = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

export function hasArabic(text: string): boolean {
  return ARABIC_LETTER.test(text);
}

/**
 * Converts logical Arabic letters into their contextual presentation forms
 * (initial / medial / final / isolated), which is what a PDF text run needs
 * because PDF has no shaping engine of its own.
 */
export function shapeArabic(text: string): string {
  if (!text) {
    return "";
  }
  return hasArabic(text) ? ArabicShaper.convertArabic(text) : text;
}

/**
 * Orders a shaped string for left-to-right drawing in a right-to-left paragraph:
 * Arabic runs are reversed, Latin and digits keep their internal order.
 */
export function reorderForDisplay(
  text: string,
  direction: "rtl" | "ltr"
): string {
  if (!text) {
    return "";
  }
  if (direction === "ltr") {
    return text;
  }
  const levels = bidi.getEmbeddingLevels(text, "rtl");
  return bidi.getReorderedString(text, levels);
}

/**
 * Full pipeline for a PDF text run: shape, then reorder. Latin-only text is
 * returned untouched so numbers and URLs never get reversed.
 */
export function toPdfVisualText(
  text: string,
  direction: "rtl" | "ltr"
): string {
  if (!text) {
    return "";
  }
  if (direction === "ltr" || !hasArabic(text)) {
    return text;
  }
  return reorderForDisplay(shapeArabic(text), "rtl");
}

/** True when a string carries shaped Arabic glyphs (U+FE70..U+FEFF). */
export function isShapedArabic(text: string): boolean {
  return /[\uFE70-\uFEFF]/.test(text);
}

/**
 * Splits a right-to-left line into runs and marks the direction of each one.
 *
 * PDF has no bidi engine, so a mixed line used to be written as one visual-order string: the page
 * looked right and `pdftotext` returned the Arabic words reversed. A run is `rtl` when it carries
 * Arabic letters and `ltr` when it is Latin or a number. Consecutive Latin words are kept together
 * as one run, because `ZOOKA AI` is a single left-to-right phrase inside the sentence and must not
 * be split and mirrored word by word.
 */
export interface LineRun {
  text: string;
  rtl: boolean;
  /** Set when the next run continues the same word with no space between ("وDOCX"). */
  glue?: true;
}

/**
 * Splits a word that mixes scripts with no space between them ("وDOCX", "بـZOOKA") into
 * an Arabic piece and a left-to-right piece. Drawn as one Arabic run, the Latin letters were
 * placed one by one right to left and came out reversed ("XCOD"). Punctuation and digits stay
 * with the piece they touch.
 */
/** Arabic letters only: Arabic-Indic digits (٠-٩, ۰-۹) read left to right like any number. */
const ARABIC_LETTERS_ONLY =
  /[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const hasArabicLetter = (text: string) => ARABIC_LETTERS_ONLY.test(text);

function splitMixedWord(word: string): string[] {
  if (
    !hasArabicLetter(word) ||
    !/[A-Za-z0-9\u0660-\u0669\u06F0-\u06F9]/.test(word)
  ) {
    return [word];
  }
  return (
    word.match(
      /[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF]+[^A-Za-z0-9\u0660-\u0669\u06F0-\u06F9\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]*|[^\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF]+/g
    ) ?? [word]
  );
}

export function rtlLineRuns(text: string): LineRun[] {
  const runs: LineRun[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const pieces = splitMixedWord(word);
    pieces.forEach((piece, index) => {
      const rtl = hasArabicLetter(piece);
      const glue = index < pieces.length - 1;
      const last = runs.at(-1);
      if (
        pieces.length === 1 &&
        last &&
        !last.glue &&
        last.rtl === rtl &&
        !rtl
      ) {
        last.text = `${last.text} ${piece}`;
      } else {
        runs.push(
          glue ? { text: piece, rtl, glue: true } : { text: piece, rtl }
        );
      }
    });
  }
  return runs;
}
