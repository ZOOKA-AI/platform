"use client";

import { Download, FileUp, ShieldCheck } from "lucide-react";
import { useRef, useState } from "react";
import type { LocalProject } from "@/lib/studio";
import {
  createProjectBackup,
  MAX_BACKUP_BYTES,
  MAX_HTML_BYTES,
  MAX_PROJECTS,
  readProjectBackup,
  validateHtmlImport,
} from "@/lib/studio-tools";
import styles from "./studio.module.css";
import { useStudioConfirmation } from "./use-studio-confirmation";

export function ProjectTransfer({
  projects,
  ready,
  onSave,
  onNotice,
  lang = "ar",
}: {
  lang?: "ar" | "en";
  projects: LocalProject[];
  ready: boolean;
  onSave: (projects: LocalProject[]) => boolean;
  onNotice: (message: string) => void;
}) {
  const t = (ar: string, en: string) => (lang === "en" ? en : ar);
  const { confirmation, requestConfirmation } = useStudioConfirmation(lang);
  const htmlInput = useRef<HTMLInputElement>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const importFile = async (
    file: File | undefined,
    kind: "html" | "backup"
  ) => {
    if (!file || busy) {
      return;
    }
    setBusy(true);
    try {
      if (file.size > (kind === "html" ? MAX_HTML_BYTES : MAX_BACKUP_BYTES)) {
        onNotice(
          kind === "html"
            ? t(
                "الحد الأقصى لملف HTML هو 1 ميجابايت.",
                "The HTML file limit is 1 MB."
              )
            : t(
                "الحد الأقصى للنسخة الاحتياطية هو 5 ميجابايت.",
                "The backup limit is 5 MB."
              )
        );
        return;
      }
      const raw = await file.text();
      let incoming: LocalProject[];
      if (kind === "html") {
        const error = validateHtmlImport(file.name, raw);
        if (error) {
          onNotice(error);
          return;
        }
        incoming = [
          {
            id: crypto.randomUUID(),
            name:
              file.name.replace(/\.html?$/i, "").slice(0, 100) ||
              t("مشروع مستورد", "Imported project"),
            html: raw,
            updatedAt: new Date().toISOString(),
          },
        ];
      } else {
        incoming = readProjectBackup(raw).map((p) => ({
          ...p,
          id: crypto.randomUUID(),
        }));
        if (!incoming.length) {
          onNotice(
            t(
              "النسخة الاحتياطية لا تحتوي مشاريع.",
              "The backup contains no projects."
            )
          );
          return;
        }
      }
      if (projects.length + incoming.length > MAX_PROJECTS) {
        onNotice(
          t(
            "الحد الأقصى 100 مشروع محلي. احذف بعض المشاريع بعد تنزيل نسخة احتياطية.",
            "The limit is 100 local projects. Delete some after downloading a backup."
          )
        );
        return;
      }
      const addProjects = () => {
        if (onSave([...incoming, ...projects])) {
          onNotice(
            lang === "en"
              ? `Added ${incoming.length} project(s) locally. Imported code never runs on a Zooka server, and the preview stays isolated.`
              : `أُضيف ${incoming.length} مشروع محلياً. الكود المستورد لا يُنفّذ على خادم Zooka، وتبقى المعاينة معزولة.`
          );
        }
      };
      if (kind === "backup") {
        requestConfirmation({
          message:
            lang === "en"
              ? `Restore ${incoming.length} project(s) as new copies? Your current projects will not be replaced.`
              : `استعادة ${incoming.length} مشروع كنسخ جديدة؟ لن تُستبدل مشاريعك الحالية.`,
          label: t("استعادة", "Restore"),
          accept: addProjects,
        });
      } else {
        addProjects();
      }
    } catch (error) {
      onNotice(
        error instanceof Error
          ? error.message
          : t("تعذّرت قراءة الملف.", "Could not read the file.")
      );
    } finally {
      setBusy(false);
      if (htmlInput.current) {
        htmlInput.current.value = "";
      }
      if (backupInput.current) {
        backupInput.current.value = "";
      }
    }
  };
  const exportBackup = () => {
    const raw = createProjectBackup(projects);
    if (new Blob([raw]).size > MAX_BACKUP_BYTES) {
      onNotice(
        t(
          "مشاريعك أكبر من حد الاستعادة 5 ميجابايت. نزّل HTML لكل مشروع على حدة من المحرر.",
          "Your projects exceed the 5 MB restore limit. Download each project's HTML from the editor."
        )
      );
      return;
    }
    const url = URL.createObjectURL(
      new Blob([raw], { type: "application/json;charset=utf-8" })
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `zooka-projects-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotice(
      t(
        "طُلب تنزيل النسخة. الملف غير مشفّر؛ احفظه في مكان آمن.",
        "Backup download requested. The file is not encrypted; keep it somewhere safe."
      )
    );
  };
  return (
    <section
      aria-label={t("استيراد ونسخ المشاريع", "Import and back up projects")}
      className={styles.transferPanel}
    >
      {confirmation}
      <div>
        <strong>
          {t("عملك معك، أينما ذهبت.", "Your work goes where you go.")}
        </strong>
        <p>
          {t(
            "استورد HTML أو احتفظ بنسخة JSON. لا رفع إلى خادم ولا مزامنة سحابية.",
            "Import HTML or keep a JSON backup. No server upload and no cloud sync."
          )}
        </p>
      </div>
      <div className={styles.transferActions}>
        <button
          className={styles.secondary}
          disabled={!ready || busy}
          onClick={() => htmlInput.current?.click()}
          type="button"
        >
          <FileUp size={16} /> {t("استيراد HTML", "Import HTML")}
        </button>
        <button
          className={styles.secondary}
          disabled={!ready || busy || !projects.length}
          onClick={exportBackup}
          type="button"
        >
          <Download size={16} /> {t("نسخة احتياطية", "Backup")}
        </button>
        <button
          className={styles.secondary}
          disabled={!ready || busy}
          onClick={() => backupInput.current?.click()}
          type="button"
        >
          <ShieldCheck size={16} /> {t("استعادة JSON", "Restore JSON")}
        </button>
      </div>
      <input
        accept=".html,.htm,text/html"
        aria-label={t("ملف HTML للاستيراد", "HTML file to import")}
        hidden
        onChange={(e) => {
          importFile(e.target.files?.[0], "html");
        }}
        ref={htmlInput}
        type="file"
      />
      <input
        accept=".json,application/json"
        aria-label={t("ملف النسخة الاحتياطية", "Backup file")}
        hidden
        onChange={(e) => {
          importFile(e.target.files?.[0], "backup");
        }}
        ref={backupInput}
        type="file"
      />
    </section>
  );
}
