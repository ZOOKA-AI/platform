"use client";

import { useCallback, useEffect, useState } from "react";

interface Skill {
  name: string;
  description: string;
  instructions: string;
  enabled: boolean;
}

type Draft = Pick<Skill, "name" | "description" | "instructions">;
type Lang = "ar" | "en";
interface SkillPack {
  slug: string;
  name: string;
  version: string;
}

const emptyDraft: Draft = { name: "", description: "", instructions: "" };

export function hasSkillTrigger(description: string): boolean {
  return /use\s+when|استخدم\s+عندما/iu.test(description);
}

export function SkillsConsole({
  canManage,
  lang,
  packs,
}: {
  canManage: boolean;
  lang: Lang;
  packs: readonly SkillPack[];
}) {
  const ar = lang === "ar";
  const t = (arabic: string, english: string) => (ar ? arabic : english);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importReceipt, setImportReceipt] = useState<{
    slug: string;
    imported: number;
    skipped: number;
  } | null>(null);
  const [editor, setEditor] = useState<{
    originalName: string | null;
    draft: Draft;
  } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/workspace/skills", {
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error("Skills request failed");
      }
      const data = await response.json();
      const rows = Array.isArray(data)
        ? data
        : (data.skills ?? data.items ?? data.data);
      if (!Array.isArray(rows)) {
        throw new Error("Invalid skills response");
      }
      setSkills(rows);
      setError(null);
    } catch {
      setError(
        ar
          ? "تعذر تحميل المهارات. حاول مرة أخرى."
          : "Could not load skills. Try again."
      );
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    load();
  }, [load]);

  async function mutate(
    url: string,
    method: string,
    data?: object,
    onSuccess?: (response: Response) => Promise<void>
  ) {
    setBusy(true);
    setError(null);
    setImportReceipt(null);
    try {
      const response = await fetch(url, {
        method,
        ...(data
          ? {
              headers: { "content-type": "application/json" },
              body: JSON.stringify(data),
            }
          : {}),
      });
      if (!response.ok) {
        const messages: Record<number, string> = {
          400: t(
            "تحقق من الحقول وحاول مرة أخرى.",
            "Check the fields and try again."
          ),
          401: t("يرجى تسجيل الدخول مجدداً.", "Please sign in again."),
          403: t(
            "تحتاج إلى صلاحية المالك أو المسؤول لإجراء التغييرات.",
            "Owner or admin access is required to make changes."
          ),
          404: t(
            "لم تعد هذه المهارة موجودة. أعد تحميل القائمة.",
            "This skill no longer exists. Reload the list."
          ),
          409:
            data && "version" in data
              ? t(
                  "تغيّر إصدار الحزمة. حدّث الصفحة وحاول مرة أخرى.",
                  "The pack version changed. Refresh and try again."
                )
              : t(
                  "يوجد اسم مهارة مطابق بالفعل.",
                  "A skill with this name already exists."
                ),
        };
        throw new Error(
          messages[response.status] ??
            t(
              "تعذر حفظ التغييرات. حاول مرة أخرى.",
              "Could not save changes. Try again."
            )
        );
      }
      await onSuccess?.(response);
      setEditor(null);
      setDeleting(null);
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message !== "Failed to fetch"
          ? cause.message
          : t(
              "تعذر حفظ التغييرات. حاول مرة أخرى.",
              "Could not save changes. Try again."
            )
      );
    } finally {
      setBusy(false);
    }
  }

  function importPack(pack: SkillPack) {
    return mutate(
      `/api/workspace/skill-packs/${encodeURIComponent(pack.slug)}`,
      "POST",
      { version: pack.version },
      async (response) => {
        const { imported, skipped }: { imported: string[]; skipped: string[] } =
          await response.json();
        setImportReceipt({
          slug: pack.slug,
          imported: imported.length,
          skipped: skipped.length,
        });
      }
    );
  }

  function itemUrl(name: string) {
    return `/api/workspace/skills/${encodeURIComponent(name)}`;
  }

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="text-lg font-semibold">
          {t("مهارات مساحة العمل", "Workspace skills")}
        </h1>
        <p className="text-muted-foreground text-sm">
          {t(
            "أنشئ المهارات وحدد متى يستخدمها الوكيل.",
            "Create skills and describe when the agent should use them."
          )}
        </p>
      </header>

      {error ? (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}
      {canManage && packs.length > 0 ? (
        <section className="flex flex-col gap-2 rounded-lg border p-4">
          <h2 className="text-sm font-semibold">
            {t("حزم المهارات", "Skill packs")}
          </h2>
          <p className="text-muted-foreground text-sm">
            {t(
              "تُضاف المهارات الجديدة كمسودات معطّلة لتراجعها وتفعّلها عند الجاهزية.",
              "Review new skills as disabled drafts and enable them when ready."
            )}
          </p>
          {packs.map((pack) => (
            <div
              className="flex flex-wrap items-center justify-between gap-2"
              key={pack.slug}
            >
              <span className="text-sm">
                {pack.name} {pack.version}
              </span>
              <button
                aria-label={`${t("استيراد مسودات المهارات", "Import skill drafts")} · ${pack.name}`}
                className="rounded border px-3 py-2 text-sm"
                disabled={
                  busy || loading || Boolean(editor) || Boolean(deleting)
                }
                onClick={() => {
                  importPack(pack);
                }}
                type="button"
              >
                {t("استيراد مسودات المهارات", "Import skill drafts")}
              </button>
              {importReceipt?.slug === pack.slug ? (
                <p className="w-full text-sm" role="status">
                  {t(
                    `أُضيفت ${importReceipt.imported} مسودة. الأسماء الموجودة مسبقًا: ${importReceipt.skipped}.`,
                    `Imported drafts: ${importReceipt.imported}. Existing names: ${importReceipt.skipped}.`
                  )}
                </p>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t("المهارات", "Skills")}</h2>
        {canManage && !editor ? (
          <button
            className="rounded border px-3 py-2 text-sm"
            disabled={busy}
            onClick={() => {
              setDeleting(null);
              setEditor({ originalName: null, draft: emptyDraft });
            }}
            type="button"
          >
            {t("مهارة جديدة", "New skill")}
          </button>
        ) : null}
      </div>

      {editor ? (
        <form
          className="flex flex-col gap-3 rounded-lg border p-4"
          onSubmit={(event) => {
            event.preventDefault();
            const draft = {
              ...editor.draft,
              name: editor.draft.name.trim(),
              description: editor.draft.description.trim(),
            };
            if (
              !draft.name ||
              !draft.description ||
              !draft.instructions.trim()
            ) {
              return;
            }
            mutate(
              editor.originalName === null
                ? "/api/workspace/skills"
                : itemUrl(editor.originalName),
              editor.originalName === null ? "POST" : "PATCH",
              { ...draft, instructions: draft.instructions.trim() }
            );
          }}
        >
          <h2 className="text-sm font-semibold">
            {editor.originalName === null
              ? t("مهارة جديدة", "New skill")
              : t("تعديل المهارة", "Edit skill")}
          </h2>
          <label className="flex flex-col gap-1 text-sm">
            {t("الاسم", "Name")}
            <input
              className="bg-background rounded border px-3 py-2"
              disabled={busy}
              maxLength={64}
              onChange={(event) =>
                setEditor({
                  ...editor,
                  draft: { ...editor.draft, name: event.target.value },
                })
              }
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              required
              value={editor.draft.name}
            />
          </label>
          <p className="text-muted-foreground text-xs">
            {t(
              "استخدم حروفاً إنجليزية صغيرة وأرقاماً، وافصل الكلمات بشرطة واحدة.",
              "Use lowercase English letters and numbers, separated by single hyphens."
            )}
          </p>
          <label className="flex flex-col gap-1 text-sm">
            {t("الوصف", "Description")}
            <textarea
              className="bg-background rounded border px-3 py-2"
              disabled={busy}
              maxLength={2000}
              onChange={(event) =>
                setEditor({
                  ...editor,
                  draft: { ...editor.draft, description: event.target.value },
                })
              }
              required
              rows={3}
              value={editor.draft.description}
            />
          </label>
          {hasSkillTrigger(editor.draft.description) ? null : (
            <p className="text-sm text-amber-700" role="status">
              {t(
                "يُفضّل أن يتضمن الوصف «استخدم عندما» لتوضيح متى تُستخدم المهارة. يمكنك الحفظ رغم ذلك.",
                "Consider including “Use when” in the description to explain when to use this skill. You can still save."
              )}
            </p>
          )}
          <label className="flex flex-col gap-1 text-sm">
            {t("التعليمات", "Instructions")}
            <textarea
              className="bg-background rounded border px-3 py-2"
              disabled={busy}
              maxLength={16_000}
              onChange={(event) =>
                setEditor({
                  ...editor,
                  draft: { ...editor.draft, instructions: event.target.value },
                })
              }
              required
              rows={8}
              value={editor.draft.instructions}
            />
          </label>
          <div className="flex gap-2">
            <button
              className="bg-primary text-primary-foreground rounded px-3 py-2 text-sm disabled:opacity-40"
              disabled={
                busy ||
                !editor.draft.name.trim() ||
                !editor.draft.description.trim() ||
                !editor.draft.instructions.trim()
              }
              type="submit"
            >
              {t("حفظ", "Save")}
            </button>
            <button
              className="rounded border px-3 py-2 text-sm"
              disabled={busy}
              onClick={() => setEditor(null)}
              type="button"
            >
              {t("إلغاء", "Cancel")}
            </button>
          </div>
        </form>
      ) : null}

      {loading ? (
        <p className="text-sm" role="status">
          {t("جارٍ التحميل…", "Loading…")}
        </p>
      ) : null}
      {!loading && !error && skills.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("لا توجد مهارات بعد.", "No skills yet.")}
        </p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {skills.map((skill) => (
          <li className="rounded-lg border p-4" key={skill.name}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-medium break-words" dir="auto">
                  {skill.name}
                </h3>
                <p
                  className="text-muted-foreground text-sm break-words"
                  dir="auto"
                >
                  {skill.description}
                </p>
                <p className="mt-1 text-xs">
                  {skill.enabled
                    ? t("مفعّلة", "Enabled")
                    : t("معطّلة", "Disabled")}
                </p>
              </div>
              {canManage ? (
                <div className="flex flex-wrap gap-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      checked={skill.enabled}
                      disabled={busy || Boolean(editor)}
                      onChange={(event) => {
                        mutate(itemUrl(skill.name), "PATCH", {
                          enabled: event.target.checked,
                        });
                      }}
                      type="checkbox"
                    />
                    {t("تفعيل", "Enable")}
                    <span className="sr-only"> {skill.name}</span>
                  </label>
                  <button
                    className="rounded border px-2 py-1 text-sm"
                    disabled={busy || Boolean(editor)}
                    onClick={() => {
                      setDeleting(null);
                      setEditor({
                        originalName: skill.name,
                        draft: {
                          name: skill.name,
                          description: skill.description ?? "",
                          instructions: skill.instructions ?? "",
                        },
                      });
                    }}
                    type="button"
                  >
                    {t("تعديل", "Edit")}
                    <span className="sr-only"> {skill.name}</span>
                  </button>
                  <button
                    className="rounded border px-2 py-1 text-sm"
                    disabled={busy || Boolean(editor)}
                    onClick={() => setDeleting(skill.name)}
                    type="button"
                  >
                    {t("حذف", "Delete")}
                    <span className="sr-only"> {skill.name}</span>
                  </button>
                </div>
              ) : null}
            </div>
            {deleting === skill.name ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <p className="text-sm">
                  {t("هل تريد حذف هذه المهارة؟", "Delete this skill?")}
                </p>
                <button
                  className="bg-destructive text-destructive-foreground rounded px-2 py-1 text-sm"
                  disabled={busy}
                  onClick={() => {
                    mutate(itemUrl(skill.name), "DELETE");
                  }}
                  type="button"
                >
                  {t("تأكيد الحذف", "Confirm delete")}
                </button>
                <button
                  className="rounded border px-2 py-1 text-sm"
                  disabled={busy}
                  onClick={() => setDeleting(null)}
                  type="button"
                >
                  {t("إلغاء", "Cancel")}
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {error ? (
        <button
          className="self-start rounded border px-3 py-2 text-sm"
          disabled={loading || busy}
          onClick={() => {
            load();
          }}
          type="button"
        >
          {t("إعادة تحميل القائمة", "Reload list")}
        </button>
      ) : null}
    </div>
  );
}
