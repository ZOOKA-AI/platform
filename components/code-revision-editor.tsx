"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { confirmCodeDocument } from "@/lib/chat/code-document";
import { type CodeOrigin, prepareCodeImport } from "@/lib/chat/code-import";
import type { ImportScope } from "@/lib/chat/code-scope";

interface Props {
  id: string;
  name: string;
  initial: string;
  digest: string;
  origin: CodeOrigin;
  scope: ImportScope;
}

export function CodeRevisionEditor({
  id,
  name,
  initial,
  digest,
  origin,
  scope,
}: Props) {
  const router = useRouter();
  const [draft, setDraft] = useState(initial);
  const [mode, setMode] = useState<
    "read" | "edit" | "checking" | "unconfirmed" | "saved"
  >("read");
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function save() {
    if (
      lock.current ||
      draft === initial ||
      (mode !== "edit" && mode !== "unconfirmed")
    ) {
      return;
    }
    let source: ReturnType<typeof prepareCodeImport>;
    try {
      source = prepareCodeImport(name, draft);
    } catch {
      setError(
        "راجع حجم النص ومحارفه وأزل أي أسرار. Check text, size and credentials."
      );
      return;
    }
    lock.current = true;
    setMode("checking");
    setError("");
    try {
      await confirmCodeDocument(
        scope,
        id,
        source,
        mode === "unconfirmed",
        fetch,
        "edit",
        digest
      );
      setMode("saved");
      router.refresh();
    } catch {
      setMode("unconfirmed");
      setError(
        "تعذر تأكيد الإصدار. احتفظ بتعديلك وراجع النسخة الحالية. Save unconfirmed. Keep your changes and review the latest version."
      );
    } finally {
      lock.current = false;
    }
  }
  return (
    <div className="grid min-w-0 gap-3">
      <p className="text-muted-foreground text-xs break-all" dir="ltr">
        {origin} · SHA-256 {digest}
      </p>
      {mode === "read" ? (
        <>
          <pre
            className="max-h-96 overflow-auto rounded border p-3 text-sm"
            dir="ltr"
          >
            {initial}
          </pre>
          <Button
            onClick={() => setMode("edit")}
            type="button"
            variant="outline"
          >
            تعديل نسخة خاصة / Edit private copy
          </Button>
        </>
      ) : (
        <>
          <textarea
            aria-label="تعديل المصدر / Edit source"
            className="bg-background min-h-64 w-full rounded border p-3 font-mono text-sm"
            dir="ltr"
            onChange={(event) => setDraft(event.currentTarget.value)}
            readOnly={mode !== "edit"}
            spellCheck={false}
            value={draft}
          />
          <p className="text-muted-foreground text-xs">
            تُحفظ التعديلات في إصدار جديد بنهايات أسطر LF. Edits create a
            revision with LF line endings.
          </p>
          {mode === "saved" ? (
            <p role="status">تم الحفظ / Saved</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={mode === "checking" || draft === initial}
                onClick={save}
                type="button"
              >
                {mode === "unconfirmed"
                  ? "تحقق فقط / Check again"
                  : "حفظ إصدار / Save revision"}
              </Button>
              {mode === "edit" && (
                <Button
                  onClick={() => {
                    setDraft(initial);
                    setMode("read");
                    setError("");
                  }}
                  type="button"
                  variant="ghost"
                >
                  إلغاء / Cancel
                </Button>
              )}
            </div>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
