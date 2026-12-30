import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch: vi.fn() }));

import { retrieveVerifiedSource } from "@/lib/ai/tools/verified-sources";

const quran = { provider: "quranenc", id: "1:1", language: "en" };
const hadith = { provider: "hadeethenc", id: "2962", language: "en" };
const title = "English Translation - Rowwad Translation Center";
const description = "Translated by the team of the Rowwad Translation Center.";
const edition = {
  key: "english_rwwad",
  language_iso_code: "en",
  title,
  description,
  version: "1.0.22",
};
const verse = {
  id: "1",
  sura: "1",
  aya: "1",
  arabic_text: "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ",
  translation:
    "In the name of Allah, the Most Compassionate, the Most Merciful.",
  footnotes: "First note.\nSecond note. ",
};
const record = {
  id: "2962",
  title: "A complete heading",
  hadeeth: "An exact test excerpt, including all punctuation.\nA second line.",
  hadeeth_ar: "نص عربي للاختبار.",
  hadeeth_intro: "An introduction.",
  hadeeth_intro_ar: "",
  attribution: "Agreed upon",
  attribution_ar: "متفق عليه",
  grade: "Authentic",
  grade_ar: "صحيح",
  explanation: "Explanation on more than one line.\nNo line is dropped.",
  explanation_ar: "شرح للاختبار.",
  translations: ["ar", "en"],
  hints: ["First benefit.", "Second benefit."],
  hints_ar: ["فائدة عربية."],
  words_meanings_ar: [{ word: "لفظ", meaning: "معنى" }],
  unrequested_response_field:
    "Only selected public record fields may pass through.",
};

function json(body: unknown, init?: ResponseInit) {
  return Response.json(body, init);
}

describe("verified free source retrieval", () => {
  it("uses official GET endpoints and preserves the full translation, original, and notes unchanged", async () => {
    const fetchSource = vi
      .fn()
      .mockResolvedValueOnce(json({ translations: [edition] }))
      .mockResolvedValueOnce(json({ result: verse }))
      .mockResolvedValueOnce(json({ translations: [edition] }));
    const response = await retrieveVerifiedSource(quran, { fetchSource });
    expect(response).toMatchObject({
      ok: true,
      source: {
        id: "1:1",
        language: "en",
        title,
        text: verse.translation,
        originalText: verse.arabic_text,
        footnotes: verse.footnotes,
        version: edition.version,
        exactText: true,
        attribution: {
          translator: "Rowwad Translation Center",
          publisher: "Rowwad Translation Center",
          rightsUrl: "https://quranenc.com/en/home#terms_modal",
        },
      },
    });
    expect(fetchSource.mock.calls.map(([url]) => url)).toEqual([
      "https://quranenc.com/api/v1/translations/list/en",
      "https://quranenc.com/api/v1/translation/aya/english_rwwad/1/1",
      "https://quranenc.com/api/v1/translations/list/en",
    ]);
    for (const [, init, options] of fetchSource.mock.calls) {
      expect(init).toMatchObject({
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        headers: { accept: "application/json" },
      });
      expect(options).toMatchObject({ maxHops: 0 });
    }
  });

  it("refuses a verse when a new edition appeared between the catalogue reads", async () => {
    const fetchSource = vi
      .fn()
      .mockResolvedValueOnce(json({ translations: [edition] }))
      .mockResolvedValueOnce(json({ result: verse }))
      .mockResolvedValueOnce(
        json({ translations: [{ ...edition, version: "1.0.23" }] })
      );
    expect(await retrieveVerifiedSource(quran, { fetchSource })).toEqual({
      ok: false,
      code: "source_incomplete",
    });
  });

  it("preserves the complete hadith and associated content without returning unrequested API fields", async () => {
    const fetchSource = vi.fn().mockResolvedValueOnce(json(record));
    const response = await retrieveVerifiedSource(hadith, { fetchSource });
    expect(response).toMatchObject({
      ok: true,
      source: {
        text: record.hadeeth,
        originalText: record.hadeeth_ar,
        metadata: {
          explanation: record.explanation,
          attribution: record.attribution,
          benefit2: record.hints[1],
          arabicWord1Meaning: "معنى",
        },
        version: expect.stringMatching(
          /^API v1 snapshot SHA-256 [a-f0-9]{64}$/
        ),
        attribution: {
          publisher: "HadeethEnc",
          rightsUrl: "https://hadeethenc.com/en#terms-modal",
        },
        exactText: true,
      },
    });
    expect(JSON.stringify(response)).not.toContain(
      record.unrequested_response_field
    );
    expect(fetchSource.mock.calls[0][0]).toBe(
      "https://hadeethenc.com/api/v1/hadeeths/one/?language=en&id=2962"
    );
  });

  it.each([
    { ...record, id: "12" },
    { ...record, hadeeth_ar: undefined },
    { ...record, truncated: true },
    { ...record, translations: ["ar"] },
  ])("fails closed for wrong or incomplete source data", async (document) => {
    const fetchSource = vi.fn().mockResolvedValueOnce(json(document));
    expect(await retrieveVerifiedSource(hadith, { fetchSource })).toEqual({
      ok: false,
      code: "source_incomplete",
    });
  });

  it("fails closed for partial content and oversized chunked content", async () => {
    const partial = vi
      .fn()
      .mockResolvedValueOnce(json(record, { status: 206 }));
    expect(
      await retrieveVerifiedSource(hadith, { fetchSource: partial })
    ).toEqual({ ok: false, code: "source_incomplete" });
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(300_000));
        controller.close();
      },
    });
    const oversized = vi.fn().mockResolvedValueOnce(
      new Response(stream, {
        headers: { "content-type": "application/json" },
      })
    );
    expect(
      await retrieveVerifiedSource(hadith, { fetchSource: oversized })
    ).toEqual({ ok: false, code: "source_incomplete" });
  });

  it("rejects arbitrary destinations and unverifiable publication rights before a network call", async () => {
    const fetchSource = vi.fn();
    expect(
      await retrieveVerifiedSource(
        { ...hadith, url: "https://example.test" },
        { fetchSource }
      )
    ).toEqual({ ok: false, code: "invalid_request" });
    expect(
      await retrieveVerifiedSource(
        { provider: "islamhouse", id: "123", language: "en" },
        { fetchSource }
      )
    ).toEqual({ ok: false, code: "display_rights_unverified" });
    expect(fetchSource).not.toHaveBeenCalled();
  });
});
