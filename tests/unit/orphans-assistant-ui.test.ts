import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OrphansAssistant,
  type OrphansTranscriptItem,
  streamOrphansReply,
} from "@/components/orphans/assistant";
import { SourceCard, sourceRecord } from "@/components/orphans/source-card";
import { getPlatformOrphansBinding } from "@/lib/orphans/bridge-binding";
import {
  requestOrphans,
  trustedOrphansParent,
} from "@/lib/orphans/widget-transport";
import { requireTestValue } from "@/tests/helpers/require-test-value";

const record = {
  provider: "hadeethenc",
  kind: "hadith",
  id: "123",
  language: "en",
  exactText: true,
  title: "Fixture",
  text: `start\n${"A ".repeat(700)}<script>end</script>`,
  originalText: "نصّ\n  كامل",
  footnotes: "Complete footnote",
  metadata: { interpretation: "All notes" },
  version: "content-sha256:v1",
  sourceUrl: "https://hadeethenc.com/en/browse/hadith/123",
  attribution: {
    publisher: "Publisher",
    translator: "Translator",
    rightsUrl: "https://hadeethenc.com/en#terms-modal",
  },
} as const;
afterEach(() => vi.unstubAllGlobals());
describe("private Zekr assistant presentation", () => {
  it("sends standalone visitors to the official partner portal and hides private actions", () => {
    const html = renderToStaticMarkup(
      createElement(OrphansAssistant, {
        binding: getPlatformOrphansBinding({ VERCEL_ENV: "production" }),
      })
    );
    expect(html).toContain(
      'href="https://quran.zekr.by.zooka-ai.com/OrphansService"'
    );
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<textarea");
  });
  it("renders all text, markup literals, attribution, source version and authorized links", () => {
    const html = renderToStaticMarkup(
      createElement(SourceCard, {
        ar: false,
        record: sourceRecord.parse(record),
      })
    );
    for (const expected of [
      record.text.replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
      record.originalText,
      record.footnotes,
      record.metadata.interpretation,
      record.version,
      record.sourceUrl,
      record.attribution.publisher,
      record.attribution.translator,
    ]) {
      expect(html).toContain(expected);
    }
    expect(html).not.toContain("<script>");
    expect(html).toContain('translate="no"');
    expect(html).toContain("whitespace-pre-wrap");
    expect(html).toContain("[unicode-bidi:plaintext]");
    for (const url of [
      "https://hadeethenc.com.other.example/a",
      "https://example.test",
      "http://hadeethenc.com",
      "https://example.test@hadeethenc.com",
    ]) {
      expect(
        sourceRecord.safeParse({ ...record, sourceUrl: url }).success
      ).toBe(false);
    }
  });
  it("renders an identical Arabic hadith once and keeps every distinct original and translated character", () => {
    const arabic = "حديثٌ مضبوطًـ\n بسطر ثانٍ";
    const html = (originalText: string) =>
      renderToStaticMarkup(
        createElement(SourceCard, {
          ar: true,
          record: sourceRecord.parse({
            ...record,
            language: "ar",
            text: arabic,
            originalText,
          }),
        })
      );
    const single = html(arabic);
    expect(single.split(arabic)).toHaveLength(2);
    for (const field of [
      record.version,
      record.sourceUrl,
      record.attribution.rightsUrl,
      record.attribution.translator,
      record.footnotes,
      record.metadata.interpretation,
    ]) {
      expect(single).toContain(field);
    }
    const changed = arabic.replace("ض", "ص");
    const distinct = html(changed);
    expect(distinct).toContain(arabic);
    expect(distinct).toContain(changed);
  });
  it("keeps a verified card when a later step fails, and reopens a persisted rights outcome", async () => {
    const binding = {
      portalOrigin: "https://quran.zekr.by.zooka-ai.com",
      platformOrigin: "https://zooka-ai.com",
    };
    const parent = { postMessage: vi.fn() },
      browser = new EventTarget();
    vi.stubGlobal(
      "window",
      Object.assign(browser, {
        parent,
        location: { origin: binding.platformOrigin },
        setTimeout,
        clearTimeout,
      })
    );
    vi.stubGlobal("document", {
      referrer: `${binding.portalOrigin}/OrphansService`,
    });
    let visible: OrphansTranscriptItem[] = [];
    const run = (command: Parameters<typeof streamOrphansReply>[1]) =>
      streamOrphansReply(
        crypto.randomUUID(),
        command,
        binding,
        new AbortController().signal,
        (update) => {
          visible = update(visible);
        },
        () => undefined
      );
    const stream = (events: unknown[], ok = true) => {
      const id = requireTestValue(
        parent.postMessage.mock.calls.findLast(
          ([msg]) => msg.type === "zooka:orphans:request"
        )
      )[0].id;
      const post = (msg: unknown) =>
        browser.dispatchEvent(
          Object.assign(new Event("message"), {
            source: parent,
            origin: binding.portalOrigin,
            data: msg,
          })
        );
      post({
        id,
        type: "zooka:orphans:chunk",
        chunk: `${events.map((e) => JSON.stringify(e)).join("\n")}\n`,
      });
      if (ok) {
        post({ id, type: "zooka:orphans:response", result: "ok" });
      }
    };
    const verified = { type: "source", record };
    const message = run({ action: "message", text: "أظهر النصوص" });
    stream(
      [verified, { type: "error", text: "private backend diagnostic" }],
      false
    );
    await expect(message).rejects.toThrow(/^unavailable$/);
    expect(visible).toEqual([{ type: "user", text: "أظهر النصوص" }, verified]);
    const failure = {
      type: "source_outcome",
      reason: "display_rights_unverified",
      provider: "islamhouse",
      id: "12",
      language: "ar",
    };
    const lookup = run({
      action: "source",
      source: { provider: "islamhouse", id: "12", language: "ar" },
    });
    stream([failure, { type: "done" }]);
    await lookup;
    expect(visible).toEqual([
      { type: "user", text: "أظهر النصوص" },
      verified,
      failure,
    ]);
    const reopen = run({ action: "history" });
    stream([
      { type: "history", events: [verified, failure] },
      { type: "done" },
    ]);
    await reopen;
    expect(visible).toEqual([verified, failure]);
  });
  it("limits the widget to official embedded parents and binds chunks to origin, source and id", async () => {
    const origin = "https://quran.zekr.by.zooka-ai.com";
    const binding = {
      portalOrigin: origin,
      platformOrigin: "https://zooka-ai.com",
    };
    const browser = new EventTarget();
    const parent = { postMessage: vi.fn() };
    const sdkWindow = Object.assign(browser, {
      parent,
      location: { origin: binding.platformOrigin },
      setTimeout,
      clearTimeout,
    });
    vi.stubGlobal("window", sdkWindow);
    vi.stubGlobal("document", { referrer: "https://not-zekr.example/" });
    expect(trustedOrphansParent(binding)).toBeNull();
    vi.stubGlobal("document", { referrer: `${origin}/OrphansService` });
    expect(trustedOrphansParent(binding)).toBe(origin);
    const evidence: unknown[] = [];
    const call = requestOrphans(
      { action: "history" },
      (event) => evidence.push(event),
      new AbortController().signal,
      binding
    );
    const [body, sentOrigin] = parent.postMessage.mock.calls[0];
    expect(sentOrigin).toBe(origin);
    const send = (data: object, from = origin, source: unknown = parent) => {
      const event = Object.assign(new Event("message"), {
        origin: from,
        source,
        data: { id: body.id, ...data },
      });
      browser.dispatchEvent(event);
    };
    send(
      { type: "zooka:orphans:chunk", chunk: "INVALID\n" },
      "https://untrusted.example"
    );
    send({ type: "zooka:orphans:chunk", chunk: "INVALID\n" }, origin, {});
    send({ type: "zooka:orphans:chunk", chunk: '{"type":"his' });
    send({
      type: "zooka:orphans:chunk",
      chunk: 'tory","events":[]}\n{"type":"done"}\n',
    });
    send({ type: "zooka:orphans:response", result: "ok" });
    await call;
    expect(evidence).toEqual([
      { type: "history", events: [] },
      { type: "done" },
    ]);
  });
});

it("requires a matched pair of exact Preview origins and its own Vercel binding", async () => {
  const { getPlatformOrphansBinding: binding } = await import(
    "@/lib/orphans/bridge-binding"
  );
  const portalOrigin = "https://zekr-ai-git-feat-orphans-example.vercel.app",
    platformOrigin = "https://chatbot-git-feat-workspace-example.vercel.app";
  const env = {
    VERCEL_ENV: "preview",
    ORPHANS_AGENT_PREVIEW_ZEKR_ORIGIN: portalOrigin,
    ORPHANS_AGENT_PREVIEW_PLATFORM_ORIGIN: platformOrigin,
    VERCEL_BRANCH_URL: new URL(platformOrigin).host,
  };
  expect(binding(env)).toEqual({ portalOrigin, platformOrigin });
  expect(binding({ ...env, VERCEL_BRANCH_URL: "other.vercel.app" })).toBeNull();
  expect(
    binding({
      ...env,
      ORPHANS_AGENT_PREVIEW_ZEKR_ORIGIN: "https://quran.zekr.by.zooka-ai.com",
    })
  ).toBeNull();
  expect(
    binding({
      ...env,
      ORPHANS_AGENT_PREVIEW_PLATFORM_ORIGIN: "https://zooka-ai.com",
    })
  ).toBeNull();
  expect(
    binding({ ...env, ORPHANS_AGENT_PREVIEW_ZEKR_ORIGIN: `${portalOrigin}/` })
  ).toBeNull();
});
