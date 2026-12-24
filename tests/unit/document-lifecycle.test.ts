import { describe, expect, it, vi } from "vitest";
import type { UIArtifact } from "@/components/artifact";
import {
  assertDocumentContent,
  documentAttemptCache,
  documentSignal,
  persistVerifiedDocument,
} from "@/lib/artifacts/document-lifecycle";
import {
  documentRequested,
  operationalRequestWithoutDocument,
} from "@/lib/artifacts/request-intent";
import { applyDocumentDelta, hideDocument } from "@/lib/artifacts/stream-state";

const initial = (): UIArtifact => ({
  documentId: "init",
  title: "",
  content: "",
  kind: "text",
  status: "idle",
  isVisible: false,
  boundingBox: { top: 0, left: 0, width: 0, height: 0 },
});

describe("verified document lifecycle", () => {
  it("replays the same tool attempt without another generation or chargeable call", async () => {
    const once = documentAttemptCache();
    const run = vi.fn(async () => ({ persisted: true }));
    const [a, b] = await Promise.all([
      once("call-1", run),
      once("call-1", run),
    ]);
    expect(a).toBe(b);
    expect(run).toHaveBeenCalledTimes(1);
    await once("call-2", run);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it.each(["", "  ", "[Insert Date]", "Plan for [Team/Individual]", "[Topic]"])(
    "rejects incomplete content %j before save",
    async (content) => {
      const save = vi.fn();
      await expect(
        persistVerifiedDocument({
          content,
          signal: documentSignal(),
          save,
          read: async () => undefined,
        })
      ).rejects.toThrow();
      expect(save).not.toHaveBeenCalled();
    }
  );
  it("saves once and requires matching readback", async () => {
    const save = vi.fn(async () => []);
    const read = vi.fn(async () => ({ content: "محتوى محفوظ" }));
    await expect(
      persistVerifiedDocument({
        content: "محتوى محفوظ",
        signal: documentSignal(),
        save,
        read,
      })
    ).resolves.toEqual({ content: "محتوى محفوظ" });
    expect(save).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it.each([undefined, { content: "" }, { content: "old revision" }])(
    "never verifies missing or stale readback",
    async (stored) => {
      await expect(
        persistVerifiedDocument({
          content: "new revision",
          signal: documentSignal(),
          save: async () => [],
          read: async () => stored,
        })
      ).rejects.toThrow("document_readback_unverified");
    }
  );
  it("does not save an already cancelled operation", async () => {
    const controller = new AbortController();
    controller.abort();
    const save = vi.fn();
    await expect(
      persistVerifiedDocument({
        content: "draft",
        signal: controller.signal,
        save,
        read: async () => undefined,
      })
    ).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
  });
  it("bounds waiting for a stalled save without retrying it", async () => {
    const controller = new AbortController();
    const save = vi.fn(() => new Promise(() => undefined));
    const pending = persistVerifiedDocument({
      content: "draft",
      signal: controller.signal,
      save,
      read: async () => undefined,
    });
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("limits generated document size", () => {
    expect(() => assertDocumentContent("x".repeat(200_001))).toThrow(
      "document_too_large"
    );
  });
});

describe("artifact streaming state", () => {
  it("routes a kind change and immediate text deltas without dropping content", () => {
    let state = { ...initial(), kind: "code" as const } as UIArtifact;
    for (const delta of [
      { type: "data-kind", data: "text" },
      { type: "data-id", data: "doc-a" },
      { type: "data-title", data: "تقرير" },
      { type: "data-clear", data: null },
      { type: "data-textDelta", data: "مرحبا " },
      { type: "data-textDelta", data: "بالعالم" },
      { type: "data-finish", data: null },
    ] as const) {
      state = applyDocumentDelta(state, delta);
    }
    expect(state).toMatchObject({
      content: "مرحبا بالعالم",
      kind: "text",
      status: "idle",
      isVisible: false,
    });
    expect(state.error).toBeUndefined();
  });
  it("minimizes streaming and completed content without losing it or re-opening", () => {
    for (const status of ["streaming", "idle"] as const) {
      let state = hideDocument({
        ...initial(),
        documentId: "doc-a",
        content: "saved draft",
        status,
        isVisible: true,
      });
      expect(state).toMatchObject({
        content: "saved draft",
        status,
        isVisible: false,
      });
      state = applyDocumentDelta(state, {
        type: "data-textDelta",
        data: " more",
      });
      expect(state.isVisible).toBe(false);
      expect({ ...state, isVisible: true }.content).toBe("saved draft more");
    }
  });
  it("does not treat a title-only stream as complete", () => {
    const state = applyDocumentDelta(
      { ...initial(), title: "title only", status: "streaming" },
      { type: "data-finish", data: null }
    );
    expect(state).toMatchObject({
      status: "idle",
      error: "document_empty_or_interrupted",
    });
  });
  it("ignores late deltas after cancellation or watchdog failure", () => {
    const state = {
      ...initial(),
      content: "partial",
      error: "document_cancelled_not_verified",
    };
    expect(
      applyDocumentDelta(state, { type: "data-textDelta", data: "late" })
    ).toBe(state);
  });
  it("retains partial content and explicit failure after finish", () => {
    let state = applyDocumentDelta(
      { ...initial(), content: "partial" },
      {
        type: "data-document-error",
        data: "document_generation_or_save_failed",
      }
    );
    state = applyDocumentDelta(state, { type: "data-finish", data: null });
    expect(state).toMatchObject({
      content: "partial",
      status: "idle",
      error: "document_generation_or_save_failed",
    });
  });
});

describe("document intent admission", () => {
  it.each([
    "صلح الوكيل والمهارات والموصلات",
    "افحص المستودع ثم انشر الإصلاح",
    "Fix the platform and deploy",
    "Audit repository; do not create a document",
  ])("does not replace operational work: %s", (text) => {
    expect(operationalRequestWithoutDocument(text)).toBe(true);
  });
  it.each([
    "اكتب تقرير عن الإصلاح",
    "Create a report about the audit",
    "جهز مستند",
    "اكتب مقال",
  ])("allows explicit document requests: %s", (text) => {
    expect(documentRequested(text)).toBe(true);
    expect(operationalRequestWithoutDocument(text)).toBe(false);
  });
});
