import { defaultMarkdownParser } from "prosemirror-markdown";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDocumentEditSession,
  type DocumentDraft,
  documentDownload,
  draftFromDocument,
  saveDocumentRevision,
  type VerifiedDocumentSave,
} from "@/lib/artifacts/document-save";
import type { Document } from "@/lib/db/schema";

const ID = "33333333-3333-4333-8333-333333333333";
const BODY =
  "# عنوان المحتوى الجديد\n\n- العنصر الأول\n- العنصر الثاني\n- العنصر الثالث\n- العنصر الرابع\n\n**تنسيق محفوظ** و`QA-INLINE-CODE`.";

function version(
  content = "# المسودة الأصلية",
  title = "عنوان المستند",
  index = 1
): Document {
  return {
    id: ID,
    title,
    content,
    kind: "text",
    createdAt: new Date(Date.UTC(2026, 11, 8, 9, 13, index)),
    userId: "55555555-5555-4555-8555-555555555555",
    organizationId: "44444444-4444-4444-8444-444444444444",
  };
}

function result(document: Document): VerifiedDocumentSave {
  return { document, versions: [document] };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

afterEach(() => vi.useRealTimers());

describe("document save acknowledgement", () => {
  it("confirms a slow HTTP 200 only after a matching fresh GET", async () => {
    vi.useFakeTimers();
    const stored = version(BODY);
    const draft = draftFromDocument(stored);
    const readback = deferred<Response>();
    const request = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10_500));
        return Response.json([stored]);
      })
      .mockImplementationOnce(() => readback.promise);
    const completed = vi.fn();
    const save = saveDocumentRevision(draft, request).then(completed);

    await vi.advanceTimersByTimeAsync(10_501);
    expect(request).toHaveBeenCalledTimes(2);
    expect(completed).not.toHaveBeenCalled();
    expect(request.mock.calls[0]).toEqual([
      `/api/document?id=${ID}`,
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
      }),
    ]);
    expect(request.mock.calls[1]).toEqual([
      `/api/document?id=${ID}`,
      expect.objectContaining({
        credentials: "same-origin",
        cache: "no-store",
      }),
    ]);
    readback.resolve(Response.json([stored]));
    await save;
    expect(completed).toHaveBeenCalledWith(
      expect.objectContaining({
        document: expect.objectContaining({
          title: draft.title,
          content: BODY,
        }),
      })
    );
  });

  it("reconciles a committed write whose response was lost without another POST", async () => {
    const stored = version(BODY);
    const request = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new DOMException("Response lost", "TimeoutError"))
      .mockResolvedValueOnce(Response.json([stored]));

    const saved = await saveDocumentRevision(
      draftFromDocument(stored),
      request
    );

    expect(saved.document.content).toBe(BODY);
    expect(request).toHaveBeenCalledTimes(2);
    expect(
      request.mock.calls.filter(([, options]) => options?.method === "POST")
    ).toHaveLength(1);
  });

  it.each([
    { label: "old body", stored: version("# old body", "العنوان المعدّل") },
    { label: "old metadata title", stored: version(BODY, "عنوان سابق") },
    {
      label: "another document",
      stored: {
        ...version(BODY, "العنوان المعدّل"),
        id: "66666666-6666-4666-8666-666666666666",
      },
    },
    {
      label: "missing revision",
      stored: { ...version(BODY, "العنوان المعدّل"), createdAt: null },
    },
  ])(
    "does not call a 200 saved when readback has $label",
    async ({ stored }) => {
      const draft = draftFromDocument(version(BODY, "العنوان المعدّل"));
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json([draft]))
        .mockResolvedValueOnce(Response.json([stored]));
      await expect(saveDocumentRevision(draft, request)).rejects.toThrow(
        "document_save_not_verified"
      );
      expect(request).toHaveBeenCalledTimes(2);
    }
  );

  it("keeps a failed readback unconfirmed without retrying the write", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([version(BODY)]))
      .mockResolvedValueOnce(new Response("Unavailable", { status: 503 }));
    await expect(
      saveDocumentRevision(draftFromDocument(version(BODY)), request)
    ).rejects.toThrow("document_readback_failed");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not send a blank metadata title", async () => {
    const request = vi.fn<typeof fetch>();
    await expect(
      saveDocumentRevision(draftFromDocument(version(BODY, "  ")), request)
    ).rejects.toThrow("document_title_required");
    expect(request).not.toHaveBeenCalled();
  });
});

describe("serialized local document edits", () => {
  it("debounces metadata and body together into the newest snapshot", async () => {
    vi.useFakeTimers();
    const save = vi.fn(async (draft: DocumentDraft) =>
      result({ ...version(), ...draft })
    );
    const session = createDocumentEditSession({ id: ID, save });
    session.hydrate(version());
    session.edit({ content: "# first keystroke" });
    session.scheduleSave();
    await vi.advanceTimersByTimeAsync(1000);
    session.edit({ content: BODY, title: "اسم الملف النهائي" });
    session.scheduleSave();
    await vi.advanceTimersByTimeAsync(1999);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        content: BODY,
        title: "اسم الملف النهائي",
      })
    );
    expect(session.getSnapshot().status).toBe("idle");
  });

  it("does not retry an ambiguous save on subsequent typing", async () => {
    vi.useFakeTimers();
    const save = vi.fn().mockRejectedValue(new Error("readback failed"));
    const session = createDocumentEditSession({ id: ID, save });
    session.hydrate(version());
    session.edit({ content: "# first edit" });
    session.scheduleSave();
    await vi.advanceTimersByTimeAsync(2000);
    expect(session.getSnapshot().status).toBe("unconfirmed");
    session.edit({ content: BODY });
    session.scheduleSave();
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().draft?.content).toBe(BODY);
  });

  it("cancels pending writes when switching documents and when explicitly checking the saved copy", async () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const read = vi.fn().mockResolvedValue([version()]);
    const session = createDocumentEditSession({ id: ID, save, read });
    session.hydrate(version());
    session.edit({ content: BODY });
    session.scheduleSave();
    session.cancelScheduledSave();
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
    session.scheduleSave();
    await session.verify();
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().status).toBe("unconfirmed");
    expect(session.getSnapshot().draft?.content).toBe(BODY);
  });

  it("does not replace a newer Arabic list with an older successful heading save", async () => {
    const first = deferred<VerifiedDocumentSave>();
    const second = deferred<VerifiedDocumentSave>();
    const save = vi
      .fn<(draft: DocumentDraft) => Promise<VerifiedDocumentSave>>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const session = createDocumentEditSession({ id: ID, save });
    session.hydrate(version());
    session.edit({ content: "# عنوان المحتوى الجديد" });
    const pending = session.save();
    session.edit({ content: BODY, title: "اسم الملف الجديد" });
    expect(session.save()).toBe(pending);
    expect(save).toHaveBeenCalledTimes(1);

    first.resolve(
      result(version("# عنوان المحتوى الجديد", "عنوان المستند", 2))
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(save).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot().draft).toMatchObject({
      content: BODY,
      title: "اسم الملف الجديد",
    });
    expect(session.getSnapshot().status).toBe("saving");
    expect(save.mock.calls[1][0]).toMatchObject({
      content: BODY,
      title: "اسم الملف الجديد",
    });

    second.resolve(result(version(BODY, "اسم الملف الجديد", 3)));
    await pending;
    expect(session.getSnapshot().status).toBe("idle");
    expect(session.getSnapshot().saved).toMatchObject({
      content: BODY,
      title: "اسم الملف الجديد",
    });
  });

  it("preserves the draft through a failed acknowledgement and verifies a late commit by reading only", async () => {
    const save = vi
      .fn()
      .mockRejectedValue(new Error("document_save_not_verified"));
    const lateCommit = version(BODY, "عنوان محلي", 3);
    const read = vi.fn().mockResolvedValue([version(), lateCommit]);
    const session = createDocumentEditSession({ id: ID, save, read });
    session.hydrate(version());
    session.edit({ content: BODY, title: lateCommit.title });
    await session.save();

    expect(session.getSnapshot().status).toBe("unconfirmed");
    session.hydrate(version());
    expect(session.getSnapshot().draft).toMatchObject({
      content: BODY,
      title: lateCommit.title,
    });
    await session.verify();

    expect(session.getSnapshot().status).toBe("idle");
    expect(save).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("does not drain queued writes automatically after an ambiguous first write", async () => {
    const first = deferred<VerifiedDocumentSave>();
    const save = vi.fn().mockImplementation(() => first.promise);
    const session = createDocumentEditSession({ id: ID, save });
    session.hydrate(version());
    session.edit({ content: "# first edit" });
    const pending = session.save();
    session.edit({ content: BODY });
    expect(session.save()).toBe(pending);
    first.reject(new Error("readback failed"));
    await pending;

    expect(save).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().draft?.content).toBe(BODY);
    expect(session.getSnapshot().status).toBe("unconfirmed");
  });

  it("can confirm an older attempted revision without discarding newer unsaved text", async () => {
    const save = vi.fn().mockRejectedValue(new Error("response lost"));
    const read = vi
      .fn()
      .mockResolvedValue([version("# saved first edit", "عنوان المستند", 2)]);
    const session = createDocumentEditSession({ id: ID, save, read });
    session.hydrate(version());
    session.edit({ content: "# saved first edit" });
    await session.save();
    session.edit({ content: BODY });
    await session.verify();

    expect(session.getSnapshot().status).toBe("dirty");
    expect(session.getSnapshot().saved?.content).toBe("# saved first edit");
    expect(session.getSnapshot().draft?.content).toBe(BODY);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("saves a metadata-only rename, reopens it, and exports the real edited bytes under that title", async () => {
    let stored = version(BODY);
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async (_url, options) => {
        if (options?.method === "POST") {
          const payload = JSON.parse(String(options.body));
          stored = {
            ...stored,
            ...payload,
            createdAt: new Date("2026-12-08T09:14:00Z"),
          };
        }
        return Response.json([stored]);
      });
    const session = createDocumentEditSession({
      id: ID,
      save: (draft) => saveDocumentRevision(draft, request),
    });
    session.hydrate(stored);
    session.edit({ title: "تقرير الاعتماد النهائي" });
    await session.save();

    expect(session.getSnapshot().status).toBe("idle");
    const reopened = createDocumentEditSession({ id: ID });
    reopened.hydrate(stored);
    expect(reopened.getSnapshot().draft?.title).toBe("تقرير الاعتماد النهائي");
    const reopenedDraft = reopened.getSnapshot().draft;
    if (!reopenedDraft) {
      throw new Error("Expected the saved draft after reopening");
    }
    const download = documentDownload(reopenedDraft, true);
    expect(download.filename).toBe("تقرير-الاعتماد-النهائي.md");
    const bytes = await download.blob.text();
    expect(bytes).toBe(BODY);
    const parsed = defaultMarkdownParser.parse(bytes).toJSON();
    expect(parsed.content[0]).toMatchObject({
      type: "heading",
      content: [{ text: "عنوان المحتوى الجديد" }],
    });
    expect(parsed.content[1]).toMatchObject({ type: "bullet_list" });
    expect(parsed.content[1].content).toHaveLength(4);
    expect(bytes).toContain("**تنسيق محفوظ**");
    expect(bytes).toContain("`QA-INLINE-CODE`");
  });

  it("exports an unconfirmed local draft with an explicit filename instead of old saved bytes", async () => {
    const download = documentDownload(
      draftFromDocument(version(BODY, "عنوان جديد")),
      false
    );
    expect(download.filename).toBe("عنوان-جديد-unverified-draft.md");
    expect(await download.blob.text()).toBe(BODY);
  });
});
