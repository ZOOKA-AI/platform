"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import {
  alertKey,
  consentKey,
  read,
  save,
  watch,
} from "@/lib/settings/preferences";
import { writeProfile } from "@/lib/settings/profile-action";
import { useProfile } from "./use-profile";

const button =
  "min-h-11 rounded-lg border px-4 text-sm hover:bg-muted disabled:opacity-50";

async function thumbnail(file: File) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 2_097_152
  ) {
    throw new Error("Invalid profile photo type or size");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 112;
    const size = Math.min(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    if (!ctx || !size) {
      throw new Error("Cannot render profile photo");
    }
    ctx.drawImage(
      bitmap,
      (bitmap.width - size) / 2,
      (bitmap.height - size) / 2,
      size,
      size,
      0,
      0,
      112,
      112
    );
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    bitmap.close();
  }
}

export function ProfileEditor({ id, ar }: { id: string; ar: boolean }) {
  const { data, mutate, isLoading } = useProfile(id);
  const [editing, setEditing] = useState<{
    name: string;
    photo: string;
  } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  if (isLoading) {
    return <p>{ar ? "جارٍ التحميل…" : "Loading…"}</p>;
  }
  if (!data) {
    return (
      <div className="grid gap-2 text-sm" role="alert">
        <p>{ar ? "تعذّر تحميل الملف الشخصي" : "Profile unavailable"}</p>
        <button
          className={button}
          onClick={async () => {
            await mutate().catch(() => null);
          }}
          type="button"
        >
          {ar ? "إعادة المحاولة" : "Retry"}
        </button>
      </div>
    );
  }
  const draft = editing ?? data;
  async function commit(reset: boolean) {
    setBusy(true);
    try {
      const result = await writeProfile(
        id,
        reset ? { name: "", photo: "" } : draft
      );
      if (!result) {
        throw new Error("Profile could not be saved");
      }
      await mutate(result, false);
      setEditing(null);
      setMessage(ar ? "تم الحفظ" : "Saved");
    } catch {
      setMessage(ar ? "تعذّر الحفظ" : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      {draft.photo && (
        <Image
          alt={ar ? "معاينة الصورة" : "Preview"}
          className="size-14 rounded-full"
          height={56}
          src={draft.photo}
          unoptimized
          width={56}
        />
      )}
      {draft.photo && (
        <button
          className={button}
          disabled={busy}
          onClick={() => {
            setEditing({ ...draft, photo: "" });
            setMessage("");
          }}
          type="button"
        >
          {ar ? "إزالة الصورة" : "Remove photo"}
        </button>
      )}
      <label>
        {ar ? "اسم العرض" : "Display name"}
        <input
          className="mt-1 block min-h-11 w-full rounded-lg border bg-transparent px-3"
          disabled={busy}
          maxLength={60}
          onChange={(e) => {
            setEditing({ ...draft, name: e.target.value });
            setMessage("");
          }}
          value={draft.name}
        />
      </label>
      <label>
        {ar ? "صورة حتى ٢ م.ب." : "Photo up to 2 MB"}
        <input
          accept="image/png,image/jpeg,image/webp"
          className="mt-2 block w-full text-xs"
          disabled={busy}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) {
              return;
            }
            setBusy(true);
            setMessage("");
            try {
              const photo = await thumbnail(file);
              setEditing({ ...draft, photo });
            } catch {
              setMessage(ar ? "تعذّر قراءة الصورة" : "Cannot read this photo");
            } finally {
              setBusy(false);
            }
          }}
          type="file"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          className={button}
          disabled={busy}
          onClick={() => commit(false)}
          type="button"
        >
          {ar ? "حفظ" : "Save"}
        </button>
        {editing && (
          <button
            className={button}
            disabled={busy}
            onClick={() => {
              setEditing(null);
              setMessage("");
            }}
            type="button"
          >
            {ar ? "إلغاء التعديلات" : "Discard changes"}
          </button>
        )}
        <button
          className={button}
          disabled={busy}
          onClick={() => commit(true)}
          type="button"
        >
          {ar ? "استعادة الافتراضي" : "Reset"}
        </button>
      </div>
      <span role="status">{message}</span>
    </div>
  );
}

export function Preference({
  id,
  ar,
  analytics = false,
}: {
  id: string;
  ar: boolean;
  analytics?: boolean;
}) {
  const key = analytics ? consentKey : alertKey(id);
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => watch(() => setValue(read(key))), [key]);
  return (
    <fieldset className="flex min-w-0 flex-wrap gap-2 border-0 p-0">
      <legend className="sr-only">
        {analytics
          ? ar
            ? "التحليلات الاختيارية"
            : "Optional analytics"
          : ar
            ? "تنبيهات تبويب المحادثة"
            : "Chat tab alerts"}
      </legend>
      {(["accepted", "rejected"] as const).map((option) => (
        <button
          aria-pressed={value === option}
          className={`${button} aria-pressed:border-primary aria-pressed:bg-primary/10`}
          key={option}
          onClick={() => setError(!save(key, option))}
          type="button"
        >
          {option === "accepted"
            ? ar
              ? "تفعيل"
              : "Enable"
            : ar
              ? "إيقاف"
              : "Disable"}
        </button>
      ))}
      {error && (
        <span role="alert">{ar ? "تعذّر الحفظ" : "Could not save"}</span>
      )}
    </fieldset>
  );
}
