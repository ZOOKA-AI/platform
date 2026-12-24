import "server-only";
import { z } from "zod";
import { type SourceCard, sourceInput } from "./scoped-contracts";

// All publisher responses are passed directly to the UI, never to a language model.
async function json(url: string) {
  const r = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
    headers: { Accept: "application/json" },
  });
  if (!r.ok || !r.body) {
    throw new Error("source");
  }
  const reader = r.body.getReader(),
    dec = new TextDecoder();
  let body = "",
    size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > 2_097_152) {
      await reader.cancel();
      throw new Error("source-too-large");
    }
    body += dec.decode(value, { stream: true });
  }
  return JSON.parse(body + dec.decode());
}
const string = z.string().min(1);
const optionalText = z.string().nullish();
const catalogSchema = z.object({
  translations: z.array(
    z
      .object({
        key: string,
        title: string,
        version: string,
        description: z.string().optional(),
        direction: z.enum(["rtl", "ltr"]),
      })
      .passthrough()
  ),
});
const counts = [
  7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111,
  110, 98, 135, 112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45,
  83, 182, 88, 75, 85, 54, 53, 89, 59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55,
  78, 96, 29, 22, 24, 13, 14, 11, 11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20,
  56, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8, 8, 19,
  5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6,
];
export async function retrieveVerifiedSource(
  raw: unknown
): Promise<SourceCard> {
  const input = sourceInput.parse(raw);
  if (input.provider === "quranenc") {
    const { key, surah, ayah } = input;
    if (ayah > counts[surah - 1]) {
      throw new Error("verse");
    }
    const base = "https://quranenc.com/api/v1",
      url = `${base}/translation/aya/${key}/${surah}/${ayah}`;
    const before = catalogSchema
      .parse(await json(`${base}/translations/list`))
      .translations.find((t) => t.key === key);
    if (!before) {
      throw new Error("translation");
    }
    const d = z
      .object({
        result: z.object({
          sura: z.coerce.number(),
          aya: z.coerce.number(),
          arabic_text: string,
          translation: string,
          footnotes: z.string(),
        }),
      })
      .parse(await json(url)).result;
    const after = catalogSchema
      .parse(await json(`${base}/translations/list`))
      .translations.find((t) => t.key === key);
    if (
      !after ||
      before.version !== after.version ||
      d.sura !== surah ||
      d.aya !== ayah
    ) {
      throw new Error("version");
    }
    return {
      source: "QuranEnc.com",
      title: after.title,
      version: after.version,
      url,
      sections: [
        d.arabic_text,
        d.translation,
        d.footnotes,
        after.description || "",
      ],
    };
  }
  if (input.provider === "hadeethenc") {
    const { language, id } = input,
      url = `https://hadeethenc.com/${language}/browse/hadith/${id}`;
    const d = z
      .object({
        id: z.coerce.string(),
        title: string,
        hadeeth: string,
        explanation: string,
        hadeeth_intro: optionalText,
        attribution: optionalText,
        grade: optionalText,
        reference: optionalText,
        hints: z.array(z.string()).nullish(),
        words_meanings: z
          .array(z.object({ word: z.string(), meaning: z.string() }))
          .nullish(),
        translations: z.array(z.string()),
      })
      .parse(
        await json(
          "https://hadeethenc.com/api/v1/hadeeths/one/?language=" +
            encodeURIComponent(language) +
            "&id=" +
            id
        )
      );
    if (d.id !== id || !d.translations.includes(language)) {
      throw new Error("hadith");
    }
    return {
      source: "HadeethEnc.com",
      title: d.title,
      url,
      sections: [
        d.hadeeth_intro,
        d.hadeeth,
        d.attribution,
        d.grade,
        d.explanation,
        ...(d.hints || []),
        ...(d.words_meanings || []).flatMap((w) => [w.word, w.meaning]),
        d.reference,
      ].filter((v): v is string => typeof v === "string"),
    };
  }
  const { id, language } = input;
  // Public developer endpoint documented by IslamHouse. Only original title/link, never partial material bodies.
  const d = z
    .object({
      id: z.coerce.string(),
      title: string,
      type: z.enum(["books", "articles", "audios", "videos", "fatwas"]),
    })
    .parse(
      await json(
        "https://api3.islamhouse.com/v3/paV29H2gm56kvLP/main/get-item/" +
          id +
          "/" +
          language +
          "/json"
      )
    );
  if (d.id !== id) {
    throw new Error("item");
  }
  return {
    source: "IslamHouse.com",
    title: d.title,
    url: `https://islamhouse.com/${language}/${d.type}/${id}/`,
    sections: [],
  };
}
