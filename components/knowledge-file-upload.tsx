"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { Lang } from "@/lib/i18n";
import { MAX_KNOWLEDGE_UPLOAD_BYTES } from "@/lib/uploads";

const knowledgeList = z.object({
  nextCursor: z.uuid().nullable(),
  uploads: z.array(z.object({ id: z.uuid(), title: z.string() })),
});

export function KnowledgeFileUpload({ lang }: { lang: Lang }) {
  const ar = lang === "ar";
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const [uploads, setUploads] = useState<
    z.infer<typeof knowledgeList>["uploads"] | null
  >(null);
  const [listError, setListError] = useState(false);
  const [cursors, setCursors] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const before = cursors.at(-1);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Revision refreshes the page after a write.
  useEffect(() => {
    const request = new AbortController();
    setListError(false);
    setNextCursor(null);
    setUploads(null);
    async function loadPage() {
      try {
        const response = await fetch(
          before
            ? `/api/workspace/knowledge?before=${before}`
            : "/api/workspace/knowledge",
          {
            cache: "no-store",
            credentials: "same-origin",
            signal: request.signal,
          }
        );
        if (!response.ok) {
          throw new Error("Knowledge request failed");
        }
        const page = knowledgeList.parse(await response.json());
        if (!request.signal.aborted) {
          setUploads(page.uploads);
          setNextCursor(page.nextCursor);
        }
      } catch {
        if (!request.signal.aborted) {
          setListError(true);
        }
      }
    }
    loadPage();
    return () => request.abort();
  }, [revision, before]);
  const sending = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || sending.current) {
      return;
    }
    if (
      !/\.(?:md|txt)$/i.test(file.name) ||
      !file.size ||
      file.size > MAX_KNOWLEDGE_UPLOAD_BYTES
    ) {
      setMessage(
        ar
          ? "اختر ملف TXT أو Markdown غير فارغ بحد أقصى 64 كيلوبايت."
          : "Choose a non-empty TXT or Markdown file up to 64 KiB."
      );
      return;
    }
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/files/upload", {
        method: "POST",
        body,
      });
      if (response.status === 401) {
        setMessage(
          ar ? "سجّل الدخول لرفع الملف." : "Sign in to upload your file."
        );
        return;
      }
      if (!response.ok) {
        throw new Error("Knowledge request failed");
      }
      const result = await response.json();
      if (!z.uuid().safeParse(result?.documentId).success) {
        throw new Error("Knowledge request failed");
      }
      setMessage(
        ar
          ? `تمت إضافة «${file.name}» إلى معرفة مساحة العمل.`
          : `Added “${file.name}” to workspace knowledge.`
      );
      if (input.current) {
        input.current.value = "";
      }
      setFile(null);
      setCursors([]);
      setRevision((value) => value + 1);
    } catch {
      setMessage(
        ar
          ? "تعذّر تأكيد رفع الملف. تحقق من ترميزه وحاول مجددًا."
          : "Could not confirm the upload. Check the file encoding and try again."
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  async function deleteFile(id: string) {
    if (sending.current || id !== pendingDelete) {
      return;
    }
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/workspace/knowledge/${id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (response.status !== 204) {
        throw new Error("Knowledge request failed");
      }
      setMessage(ar ? "حُذف ملف المعرفة." : "Knowledge file deleted.");
      setPendingDelete(null);
      setCursors([]);
      setRevision((value) => value + 1);
    } catch {
      setMessage(ar ? "تعذّر تأكيد حذف الملف." : "Could not confirm deletion.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="mb-6 space-y-3 rounded-lg border p-4"
      dir={ar ? "rtl" : "ltr"}
      lang={lang}
    >
      <form className="space-y-2" onSubmit={upload}>
        <label className="block font-medium" htmlFor="knowledge-file">
          {ar
            ? "أضِف ملفًا إلى معرفة مساحة العمل"
            : "Upload a workspace knowledge file"}
        </label>
        <p className="text-muted-foreground text-sm" id="knowledge-upload-hint">
          {ar
            ? "ملف نصي أو Markdown بترميز UTF-8، حتى 64 كيلوبايت."
            : "UTF-8 text or Markdown, up to 64 KiB."}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <input
            accept=".txt,.md"
            aria-describedby="knowledge-upload-hint"
            className="max-w-full min-w-0 text-sm"
            disabled={busy}
            id="knowledge-file"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setMessage("");
            }}
            ref={input}
            type="file"
          />
          <button
            className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50"
            disabled={busy || !file}
            type="submit"
          >
            {busy
              ? ar
                ? "جارٍ الرفع…"
                : "Uploading…"
              : ar
                ? "رفع الملف"
                : "Upload file"}
          </button>
        </div>
      </form>
      <h2 className="font-medium">
        {ar ? "ملفات المعرفة التي رفعتها" : "Your uploaded knowledge files"}
      </h2>
      {listError ? (
        <div className="text-sm" role="status">
          {ar ? "تعذّر تحميل قائمة الملفات." : "Could not load your files."}{" "}
          <button
            className="underline"
            onClick={() => setRevision((value) => value + 1)}
            type="button"
          >
            {ar ? "إعادة المحاولة" : "Retry"}
          </button>
        </div>
      ) : uploads ? (
        uploads.length > 0 ? (
          <ul className="divide-y">
            {uploads.map(({ id, title }) => (
              <li
                className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm"
                key={id}
              >
                <a
                  className="underline"
                  href={`/api/workspace/knowledge/${id}`}
                >
                  <bdi>{title}</bdi>
                </a>
                {id === pendingDelete ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <span>{ar ? "حذف هذا الملف؟" : "Delete this file?"}</span>
                    <button
                      className="underline"
                      disabled={busy}
                      onClick={() => deleteFile(id)}
                      type="button"
                    >
                      {ar ? "تأكيد الحذف" : "Confirm deletion"}
                    </button>
                    <button
                      className="underline"
                      disabled={busy}
                      onClick={() => setPendingDelete(null)}
                      type="button"
                    >
                      {ar ? "إلغاء" : "Cancel"}
                    </button>
                  </div>
                ) : (
                  <button
                    className="underline"
                    disabled={busy}
                    onClick={() => setPendingDelete(id)}
                    type="button"
                  >
                    {ar ? "حذف" : "Delete"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">
            {ar
              ? "لم ترفع ملفات معرفة بعد."
              : "You have no uploaded knowledge files yet."}
          </p>
        )
      ) : (
        <p className="text-sm" role="status">
          {ar ? "جارٍ تحميل الملفات…" : "Loading files…"}
        </p>
      )}
      {(before || nextCursor) && (
        <div className="flex gap-3 text-sm">
          {before && (
            <button
              className="underline"
              disabled={busy}
              onClick={() => {
                setCursors((history) => history.slice(0, -1));
                setPendingDelete(null);
              }}
              type="button"
            >
              {ar ? "السابق" : "Previous"}
            </button>
          )}
          {nextCursor && (
            <button
              className="underline"
              disabled={busy}
              onClick={() => {
                setCursors((history) => [...history, nextCursor]);
                setPendingDelete(null);
              }}
              type="button"
            >
              {ar ? "التالي" : "Next"}
            </button>
          )}
        </div>
      )}
      <p aria-live="polite" className="text-sm" role="status">
        {message}
      </p>
    </section>
  );
}
