"use client";

import { Download, Monitor, Save, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { type LocalProject, starterTemplates } from "@/lib/studio";
import { isolatedHtml } from "@/lib/studio/isolated-html";

const endpoint = "/api/studio/projects";
const control = "min-h-11 rounded-xl border p-2 text-sm disabled:opacity-50";
const action = `${control} flex items-center gap-2 px-3 hover:bg-muted`;
export function WorkspaceBuilder({
  lang,
  organizationId,
}: {
  lang: "ar" | "en";
  organizationId: string;
}) {
  const ar = lang === "ar";
  const [projects, setProjects] = useState<LocalProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [base, setBase] = useState<LocalProject | null>(null);
  const [name, setName] = useState<string>("");
  const [source, setSource] = useState<string>(starterTemplates[0].html);
  const [preview, setPreview] = useState(source);
  const [mobile, setMobile] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function list() {
      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
          headers: { "x-displayed-workspace": organizationId },
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error("list");
        }
        const data = await response.json();
        if (!controller.signal.aborted) {
          setProjects(data.projects);
        }
      } catch {
        if (!controller.signal.aborted) {
          setFailed(true);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }
    list();
    return () => controller.abort();
  }, [organizationId]);

  function changeSource(value: string) {
    setSource(value);
    setDirty(true);
    setMessage("");
  }
  function choose(value: string, discard = false) {
    if (!value) {
      return;
    }
    if (dirty && !discard) {
      setPending(value);
      return;
    }
    const project = projects.find((p) => p.id === value);
    const template = starterTemplates.find((t) => t.id === value);
    const html = project?.html ?? template?.html;
    if (html === undefined) {
      return;
    }
    setSource(html);
    setPreview(html);
    setName(project?.name ?? "");
    setBase(project ?? null);
    setMessage("");
    setDirty(false);
  }
  async function save() {
    if (saving || !name.trim() || !source.trim()) {
      return;
    }
    const revision = base?.name === name.trim() ? base : null;
    setSaving(true);
    try {
      const result = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-displayed-workspace": organizationId,
        },
        body: JSON.stringify({
          name: name.trim(),
          html: source,
          baseId: revision?.id ?? null,
          baseHtml: revision?.html,
        }),
      });
      if (result.status === 409) {
        setMessage(
          ar
            ? "تغيّرت المساحة أو وُجدت نسخة أخرى بهذا الاسم. نزّل تعديلاتك قبل إعادة التحميل."
            : "Workspace or revision changed, or name already used. Download your changes before reloading."
        );
        return;
      }
      if (!result.ok) {
        throw new Error("save");
      }
      const { project }: { project: LocalProject } = await result.json();
      if (!project?.id || project.html !== source) {
        throw new Error("revision");
      }
      setProjects((rows) => [
        project,
        ...rows.filter((p) => p.id !== project.id),
      ]);
      setBase(project);
      setDirty(false);
      setMessage(
        ar ? "حُفظ المشروع في مساحة العمل." : "Saved to the workspace."
      );
    } catch {
      setMessage(
        ar
          ? "تعذّر تأكيد الحفظ. نزّل نسخة ثم حدّث الصفحة."
          : "Save not confirmed. Download a copy and refresh."
      );
    } finally {
      setSaving(false);
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([source], { type: "text/html;charset=utf-8" })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "zooka-site.html";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  return (
    <main className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={ar ? "فتح مشروع أو قالب" : "Open project or template"}
          className={[control, "w-full min-w-0 sm:w-60"].join(" ")}
          disabled={saving}
          onChange={(e) => choose(e.target.value)}
          value=""
        >
          <option value="">
            {ar ? "فتح مشروع أو قالب" : "Open project or template"}
          </option>
          <optgroup label={ar ? "مشاريع المساحة" : "Workspace projects"}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </optgroup>
          <optgroup label={ar ? "قوالب" : "Templates"}>
            {starterTemplates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </optgroup>
        </select>
        <input
          aria-label={ar ? "اسم المشروع" : "Project name"}
          className={[control, "min-w-0 grow"].join(" ")}
          disabled={saving}
          maxLength={200}
          onChange={(e) => {
            setName(e.target.value);
            setMessage("");
            setDirty(true);
          }}
          placeholder={ar ? "اسم المشروع" : "Project name"}
          value={name}
        />
        <button
          className={action}
          disabled={
            saving || !name.trim() || !source.trim() || failed || loading
          }
          onClick={save}
          type="button"
        >
          <Save size={16} />
          {ar ? "حفظ في المساحة" : "Save to workspace"}
        </button>
        <button
          className={action}
          disabled={!source.trim()}
          onClick={download}
          type="button"
        >
          <Download size={16} />
          {ar ? "تنزيل HTML" : "Download HTML"}
        </button>
      </div>
      <AlertDialog
        onOpenChange={(next) => {
          if (!next) {
            setPending("");
          }
        }}
        open={Boolean(pending)}
      >
        <AlertDialogContent dir={ar ? "rtl" : "ltr"}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {ar ? "فتح مشروع آخر؟" : "Open another project?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {ar
                ? "ستفقد التعديلات غير المحفوظة."
                : "Your unsaved edits will be lost."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ar ? "إلغاء" : "Cancel"}</AlertDialogCancel>
            <AlertDialogAction onClick={() => choose(pending, true)}>
              {ar ? "تجاهل التعديلات" : "Discard edits"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <p className="text-muted-foreground text-sm" role="status">
        {failed
          ? ar
            ? "تعذّر تحميل المشاريع. يمكنك التحرير والتنزيل محليًا."
            : "Projects unavailable. Editing and download still work locally."
          : message ||
            (dirty
              ? ar
                ? "تعديلات غير محفوظة"
                : "Unsaved edits"
              : ar
                ? "المشاريع المحفوظة متاحة لأعضاء المساحة."
                : "Saved projects are shared with workspace members.")}
      </p>
      <div className="grid min-w-0 gap-3 lg:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-slate-950 p-3 text-white">
          <span
            className="flex min-h-11 items-center px-2 font-medium"
            dir="ltr"
          >
            &lt;/&gt; HTML + CSS
          </span>
          <textarea
            aria-label="HTML"
            className="min-h-72 w-full grow resize-y rounded-xl bg-slate-900 p-3 font-mono text-sm text-blue-100 lg:min-h-[450px]"
            dir="ltr"
            disabled={saving}
            onChange={(e) => changeSource(e.target.value)}
            spellCheck={false}
            value={source}
          />
        </label>
        <section className="flex min-w-0 flex-col gap-3 rounded-2xl border p-3">
          <div className="flex flex-wrap gap-2">
            <button
              className={action}
              onClick={() => setPreview(source)}
              type="button"
            >
              {ar ? "تحديث المعاينة" : "Update preview"}
            </button>
            <button
              aria-pressed={mobile}
              className={action}
              onClick={() => setMobile(!mobile)}
              type="button"
            >
              {mobile ? <Monitor size={16} /> : <Smartphone size={16} />}
              {mobile ? (ar ? "كمبيوتر" : "Desktop") : ar ? "هاتف" : "Mobile"}
            </button>
          </div>
          <iframe
            className={[
              "mx-auto h-[450px] w-full grow rounded-xl border bg-white",
              mobile ? "max-w-[360px]" : "",
            ].join(" ")}
            referrerPolicy="no-referrer"
            sandbox=""
            srcDoc={isolatedHtml(preview)}
            title={ar ? "معاينة معزولة" : "Isolated preview"}
          />
        </section>
      </div>
      <p className="text-muted-foreground text-sm">
        {ar
          ? "المعاينة تعزل السكربتات والموارد الخارجية. راجع الكود قبل تشغيل ملف HTML خارج زوكا."
          : "Preview blocks scripts and external resources. Review the source before opening the downloaded HTML outside Zooka."}
      </p>
    </main>
  );
}
