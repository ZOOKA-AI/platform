import "server-only";

import { createHash } from "node:crypto";
import { tool } from "ai";
import { z } from "zod";
import { guardedFetch } from "@/lib/studio/outbound-guard";

const QURANENC = "https://quranenc.com";
const HADEETHENC = "https://hadeethenc.com";
const responseLimit = 256 * 1024;
const transportTimeout = 10_000;

const language = z.enum(["ar", "en", "es", "fr"]);
const itemId = z.string().regex(/^[1-9][0-9]{0,9}$/);

// A reviewed catalogue: every enabled entry has an identified translator in the
// official source metadata. Verify the catalogue entry again on each read.
const quranTranslations = {
  english_rwwad: {
    language: "en",
    translator: "Rowwad Translation Center",
    marker: "Rowwad Translation Center",
    publisher: "Rowwad Translation Center",
  },
  spanish_garcia: {
    language: "es",
    translator: "Muhammad Isa Garcia",
    marker: "Muhammad Isa Garcia",
    publisher: "QuranEnc",
  },
  french_rashid: {
    language: "fr",
    translator: "Rachid Maach",
    marker: "Rachid Maach",
    publisher: "QuranEnc",
  },
} as const;
const translationKey = z.enum([
  "english_rwwad",
  "spanish_garcia",
  "french_rashid",
]);
const defaultTranslation = {
  en: "english_rwwad",
  es: "spanish_garcia",
  fr: "french_rashid",
} as const;

export const verifiedSourceInput = z.discriminatedUnion("provider", [
  z.strictObject({
    provider: z.literal("quranenc"),
    id: z
      .string()
      .regex(/^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$/)
      .refine((value) => {
        const [surah, ayah] = value.split(":").map(Number);
        return surah <= 114 && ayah <= 286;
      }),
    language: z.enum(["en", "es", "fr"]),
    translationKey: translationKey.optional(),
  }),
  z.strictObject({ provider: z.literal("hadeethenc"), id: itemId, language }),
  z.strictObject({ provider: z.literal("islamhouse"), id: itemId, language }),
]);

export interface VerifiedSourceRecord {
  provider: "quranenc" | "hadeethenc" | "islamhouse";
  kind: "quran_translation" | "hadith" | "article";
  id: string;
  language: string;
  title: string;
  text: string;
  originalText?: string;
  footnotes?: string;
  metadata?: Record<string, string>;
  sourceUrl: string;
  version: string;
  attribution: { publisher: string; translator?: string; rightsUrl: string };
  exactText: true;
}

type FailureCode =
  | "invalid_request"
  | "source_not_found"
  | "source_unavailable"
  | "source_incomplete"
  | "unsupported_translation"
  | "display_rights_unverified";
type RetrievalResult =
  | { ok: true; source: VerifiedSourceRecord }
  | { ok: false; code: FailureCode };
type FetchSource = typeof guardedFetch;

class SourceError extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(code);
    this.code = code;
  }
}

function requireSource<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new SourceError("source_incomplete");
  }
  return parsed.data;
}

// Validate bounds without trimming or modifying the publisher's actual text.
const original = z
  .string()
  .min(1)
  .max(65_536)
  .refine((value) => value.trim().length > 0);
const optionalText = z.string().max(32_768);
const sourceTitle = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => value.trim().length > 0);

async function publicJson(
  fetchSource: FetchSource,
  url: string,
  signal: AbortSignal
): Promise<unknown> {
  const response = await fetchSource(
    url,
    {
      method: "GET",
      headers: { accept: "application/json" },
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal,
    },
    { maxHops: 0 }
  );

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new SourceError(
      response.status === 404 ? "source_not_found" : "source_unavailable"
    );
  }
  if (
    response.status !== 200 ||
    response.headers.has("content-range") ||
    !response.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json") ||
    Number(response.headers.get("content-length")) > responseLimit ||
    !response.body
  ) {
    await response.body?.cancel().catch(() => undefined);
    throw new SourceError("source_incomplete");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0;
  let raw = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      length += chunk.value.byteLength;
      if (length > responseLimit) {
        throw new SourceError("source_incomplete");
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
    const document: unknown = JSON.parse(raw + decoder.decode());
    // The detail APIs return an entire source unit. Refuse an explicit partial marker.
    if (hasPartialMarker(document)) {
      throw new SourceError("source_incomplete");
    }
    return document;
  } catch {
    await reader.cancel().catch(() => undefined);
    throw new SourceError("source_incomplete");
  } finally {
    reader.releaseLock();
  }
}

function hasPartialMarker(document: unknown): boolean {
  if (!document || typeof document !== "object") {
    return false;
  }
  const value = document as Record<string, unknown>;
  if (
    value.truncated === true ||
    value.partial === true ||
    value.complete === false
  ) {
    return true;
  }
  if (!value.result || typeof value.result !== "object") {
    return false;
  }
  const contained = value.result as Record<string, unknown>;
  return (
    contained.truncated === true ||
    contained.partial === true ||
    contained.complete === false
  );
}

const quranCatalogue = z.object({
  translations: z.array(z.looseObject({ key: z.string() })).max(512),
});
const quranEdition = z.object({
  key: translationKey,
  language_iso_code: z.enum(["en", "es", "fr"]),
  title: sourceTitle,
  description: z.string().min(1).max(2048),
  version: z.string().regex(/^\d+(?:\.\d+){1,3}$/),
});
const quranVerse = z.object({
  result: z.object({
    id: itemId,
    sura: itemId,
    aya: itemId,
    arabic_text: original,
    translation: original,
    footnotes: optionalText,
  }),
});

async function quranSource(
  input: Extract<z.infer<typeof verifiedSourceInput>, { provider: "quranenc" }>,
  fetchSource: FetchSource,
  signal: AbortSignal
): Promise<VerifiedSourceRecord> {
  const key = input.translationKey ?? defaultTranslation[input.language];
  const known = quranTranslations[key];
  if (known.language !== input.language) {
    throw new SourceError("unsupported_translation");
  }

  const getEdition = async () => {
    const raw = await publicJson(
      fetchSource,
      `${QURANENC}/api/v1/translations/list/${input.language}`,
      signal
    );
    const catalogue = requireSource(quranCatalogue, raw);
    const matches = catalogue.translations.filter(
      (edition) => edition.key === key
    );
    if (matches.length !== 1) {
      throw new SourceError("source_incomplete");
    }
    const edition = requireSource(quranEdition, matches[0]);
    if (
      edition.language_iso_code !== input.language ||
      !`${edition.title}\n${edition.description}`.includes(known.marker)
    ) {
      throw new SourceError("source_incomplete");
    }
    return edition;
  };

  const [surah, ayah] = input.id.split(":");
  const edition = await getEdition();
  const verse = requireSource(
    quranVerse,
    await publicJson(
      fetchSource,
      `${QURANENC}/api/v1/translation/aya/${key}/${surah}/${ayah}`,
      signal
    )
  ).result;
  const latest = await getEdition();
  if (
    verse.sura !== surah ||
    verse.aya !== ayah ||
    edition.version !== latest.version ||
    edition.title !== latest.title ||
    edition.description !== latest.description
  ) {
    throw new SourceError("source_incomplete");
  }
  return {
    provider: "quranenc",
    kind: "quran_translation",
    id: input.id,
    language: input.language,
    title: edition.title,
    text: verse.translation,
    originalText: verse.arabic_text,
    footnotes: verse.footnotes,
    metadata: { description: edition.description, translationKey: key },
    sourceUrl: `${QURANENC}/en/browse/${key}/${surah}`,
    version: edition.version,
    attribution: {
      publisher: known.publisher,
      translator: known.translator,
      rightsUrl: `${QURANENC}/en/home#terms_modal`,
    },
    exactText: true,
  };
}

const wordMeanings = z
  .array(z.object({ word: sourceTitle, meaning: original }))
  .max(64)
  .nullish();
const hints = z.array(original).max(64);
const hadithDetail = z.object({
  id: itemId,
  title: sourceTitle,
  hadeeth: original,
  attribution: sourceTitle,
  grade: sourceTitle,
  explanation: original,
  hadeeth_intro: optionalText,
  hints,
  reference: optionalText.nullish(),
  version: z
    .string()
    .regex(/^\d+(?:\.\d+){1,3}$/)
    .optional(),
  translations: z.array(z.string()).max(128),
  hadeeth_ar: original.optional(),
  attribution_ar: sourceTitle.optional(),
  grade_ar: sourceTitle.optional(),
  explanation_ar: original.optional(),
  hadeeth_intro_ar: optionalText.optional(),
  hints_ar: hints.optional(),
  words_meanings_ar: wordMeanings,
  words_meanings: wordMeanings,
});

async function hadithSource(
  input: Extract<
    z.infer<typeof verifiedSourceInput>,
    { provider: "hadeethenc" }
  >,
  fetchSource: FetchSource,
  signal: AbortSignal
): Promise<VerifiedSourceRecord> {
  const url = new URL("/api/v1/hadeeths/one/", HADEETHENC);
  url.search = new URLSearchParams({
    language: input.language,
    id: input.id,
  }).toString();
  const detail = requireSource(
    hadithDetail,
    await publicJson(fetchSource, url.toString(), signal)
  );
  // HadeethEnc lists other available languages. Non-Arabic entries must include
  // the Arabic original and aligned source metadata as well as the requested text.
  if (
    detail.id !== input.id ||
    !detail.translations.includes(input.language) ||
    (input.language !== "ar" &&
      (!detail.hadeeth_ar ||
        !detail.attribution_ar ||
        !detail.grade_ar ||
        !detail.explanation_ar ||
        detail.hadeeth_intro_ar === undefined ||
        !detail.hints_ar))
  ) {
    throw new SourceError("source_incomplete");
  }
  const metadata: Record<string, string> = {
    attribution: detail.attribution,
    grade: detail.grade,
    explanation: detail.explanation,
    introduction: detail.hadeeth_intro,
  };
  if (detail.reference !== undefined && detail.reference !== null) {
    metadata.reference = detail.reference;
  }
  if (detail.attribution_ar) {
    metadata.arabicAttribution = detail.attribution_ar;
  }
  if (detail.grade_ar) {
    metadata.arabicGrade = detail.grade_ar;
  }
  if (detail.explanation_ar) {
    metadata.arabicExplanation = detail.explanation_ar;
  }
  if (detail.hadeeth_intro_ar !== undefined) {
    metadata.arabicIntroduction = detail.hadeeth_intro_ar;
  }
  for (const [key, values] of [
    ["benefit", detail.hints],
    ["arabicBenefit", detail.hints_ar ?? []],
  ] as const) {
    values.forEach((value, index) => {
      metadata[`${key}${index + 1}`] = value;
    });
  }
  for (const [key, values] of [
    ["word", detail.words_meanings ?? []],
    ["arabicWord", detail.words_meanings_ar ?? []],
  ] as const) {
    values.forEach(({ word, meaning }, index) => {
      metadata[`${key}${index + 1}`] = word;
      metadata[`${key}${index + 1}Meaning`] = meaning;
    });
  }

  const originalText =
    input.language === "ar" ? detail.hadeeth : detail.hadeeth_ar;
  // The publisher's API permits free display and recommends a translation
  // version when applicable. The v1 record often supplies none. Label our
  // hash as a snapshot fingerprint, and never pass it off as the edition.
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        id: detail.id,
        language: input.language,
        title: detail.title,
        text: detail.hadeeth,
        originalText,
        metadata,
      })
    )
    .digest("hex");
  return {
    provider: "hadeethenc",
    kind: "hadith",
    id: input.id,
    language: input.language,
    title: detail.title,
    text: detail.hadeeth,
    originalText,
    metadata,
    version: detail.version ?? `API v1 snapshot SHA-256 ${fingerprint}`,
    sourceUrl: `${HADEETHENC}/${input.language}/browse/hadith/${input.id}`,
    attribution: {
      publisher: "HadeethEnc",
      rightsUrl: `${HADEETHENC}/en#terms-modal`,
    },
    exactText: true,
  };
}

/** The direct endpoint uses this same read; callers need no model or paid API. */
export async function retrieveVerifiedSource(
  input: unknown,
  options: { signal?: AbortSignal; fetchSource?: FetchSource } = {}
): Promise<RetrievalResult> {
  const parsed = verifiedSourceInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "invalid_request" };
  }
  const query = parsed.data;
  // IslamHouse published the API, but no reviewed exact full-text response
  // and item-specific republication terms have been verified for this route.
  if (query.provider === "islamhouse") {
    return { ok: false, code: "display_rights_unverified" };
  }

  const deadline = AbortSignal.timeout(transportTimeout);
  const signal = options.signal
    ? AbortSignal.any([options.signal, deadline])
    : deadline;
  const fetchSource = options.fetchSource ?? guardedFetch;
  try {
    const source =
      query.provider === "quranenc"
        ? await quranSource(query, fetchSource, signal)
        : await hadithSource(query, fetchSource, signal);
    return { ok: true, source };
  } catch (error) {
    return {
      ok: false,
      code: error instanceof SourceError ? error.code : "source_unavailable",
    };
  }
}

export function createRetrieveVerifiedSources() {
  return tool({
    description:
      "Retrieve one official, complete verse translation or hadith by explicit source ID for free display. Render the complete source record separately from AI explanation. Never rewrite its text or claim success after a failed read.",
    inputSchema: verifiedSourceInput,
    execute: (input, options) =>
      retrieveVerifiedSource(input, { signal: options.abortSignal }),
  });
}
