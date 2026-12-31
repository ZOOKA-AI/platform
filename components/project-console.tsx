"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDestructiveAction } from "@/components/confirm-destructive-action";
import { QrLink } from "@/components/qr/qr-link";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  resolveWorkspaceQrId,
  workspaceQrId,
  workspaceQrLink,
} from "@/lib/qr/workspace-links";

/**
 * Projects: create one, attach agents, and read back the work it produced.
 *
 * Everything shown here comes from the API. The task list and the execution evidence are the
 * persisted rows, so work that failed is visible as failed and work that never ran stays
 * "pending" rather than being dressed up as progress.
 */

interface Project {
  id: string;
  name: string;
  summary: string | null;
  status: string;
  createdAt: string;
}
interface Agent {
  id: string;
  displayName: string;
  slug: string;
  role: string;
  status: string;
  allowedTools?: string[] | null;
}
interface TaskRow {
  id: string;
  title: string;
  status: string;
  approvalRequired: boolean;
  createdAt: string;
}
interface ExecutionRow {
  id: string;
  status: string;
  tool: string | null;
  resultSummary: string | null;
  error: string | null;
}
interface ScheduleRow {
  id: string;
  title: string;
  cronExpression: string;
  enabled: boolean;
}
interface DocumentRow {
  id: string;
  title: string;
  bytes: number;
  createdAt: string;
}
interface Detail {
  project: Project;
  agents: Agent[];
  tasks: TaskRow[];
  executions: ExecutionRow[];
  schedules: ScheduleRow[];
  documents: DocumentRow[];
}

async function call<T>(url: string, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await response.json().catch(() => ({}))) as T & {
    error?: string;
    reason?: string;
    detail?: string;
  };
  return { ok: response.ok, status: response.status, body };
}

export function ProjectConsole({
  canManage,
  displayedOrganizationId,
  lang,
}: {
  canManage: boolean;
  displayedOrganizationId: string;
  lang: "ar" | "en";
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [summary, setSummary] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const removingRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [qrHash, setQrHash] = useState("");

  const loadProjects = useCallback(async () => {
    const result = await call<{ projects: Project[] }>(
      "/api/workspace/projects",
      { headers: { "x-zooka-workspace-id": displayedOrganizationId } }
    );
    if (result.ok) {
      setProjects(result.body.projects ?? []);
      return true;
    }
    setProjects([]);
    setDetail(null);
    setAgents([]);
    setSelected(null);
    setMessage(
      result.body.error === "workspace_selection_changed"
        ? lang === "ar"
          ? "تغيرت مساحة العمل. حدّث الصفحة قبل المتابعة."
          : "The workspace changed. Refresh the page before continuing."
        : (result.body.error ?? "could_not_load_projects")
    );
    return false;
  }, [displayedOrganizationId, lang]);

  const loadDetail = useCallback(async (projectId: string) => {
    const result = await call<Detail>(`/api/workspace/projects/${projectId}`);
    setDetail(result.ok ? result.body : null);
  }, []);

  useEffect(() => {
    (async () => {
      if (!(await loadProjects())) {
        setLoading(false);
        return;
      }
      const registry = await call<{ agents: Agent[] }>("/api/agents/registry", {
        headers: { "x-zooka-workspace-id": displayedOrganizationId },
      });
      if (registry.ok) {
        setAgents(registry.body.agents ?? []);
      }
      setLoading(false);
    })();
  }, [loadProjects, displayedOrganizationId]);

  useEffect(() => {
    if (selected) {
      loadDetail(selected);
    }
  }, [selected, loadDetail]);
  useEffect(() => {
    const read = () => setQrHash(window.location.hash);
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const qrProjectId = resolveWorkspaceQrId(qrHash, "project", projects);
  useEffect(() => {
    if (!loading && qrProjectId) {
      setSelected(qrProjectId);
      document
        .getElementById(`project-${qrProjectId}`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [loading, qrProjectId]);

  const create = async () => {
    setBusy(true);
    setMessage(null);
    const result = await call<{ project: Project }>("/api/workspace/projects", {
      method: "POST",
      body: JSON.stringify({
        name,
        summary: summary || null,
        displayedOrganizationId,
      }),
    });
    setBusy(false);
    if (!result.ok) {
      setMessage(
        result.body.error === "workspace_selection_changed"
          ? lang === "ar"
            ? "تغيرت مساحة العمل. حدّث الصفحة قبل المتابعة."
            : "The workspace changed. Refresh the page before continuing."
          : result.body.error === "name_taken"
            ? "يوجد مشروع بهذا الاسم بالفعل / A project with that name already exists"
            : `${result.body.error ?? "could_not_create"}${result.body.reason ? ` (${result.body.reason})` : ""}`
      );
      return;
    }
    setName("");
    setSummary("");
    if (await loadProjects()) {
      setSelected(result.body.project.id);
    }
  };

  const rename = async (project: Project, next: string) => {
    if (!canManage || busy || !next) {
      return;
    }
    setRenaming(null);
    setBusy(true);
    try {
      const result = await call<{ project: Project }>(
        `/api/workspace/projects/${project.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ name: next }),
        }
      );
      setMessage(result.ok ? null : (result.body.error ?? "could_not_update"));
      await loadProjects();
      if (selected) {
        await loadDetail(selected);
      }
    } catch {
      setMessage(
        lang === "ar"
          ? "تعذّر التحقق من اسم المشروع. حدّث الصفحة."
          : "Could not verify the project name. Refresh the page."
      );
    } finally {
      setBusy(false);
    }
  };

  const togglePause = async (project: Project) => {
    setBusy(true);
    const result = await call<{ project: Project }>(
      `/api/workspace/projects/${project.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          status: project.status === "paused" ? "active" : "paused",
        }),
      }
    );
    setBusy(false);
    setMessage(result.ok ? null : (result.body.error ?? "could_not_update"));
    await loadProjects();
    if (selected) {
      await loadDetail(selected);
    }
  };

  const remove = async (project: Project) => {
    if (!canManage || busy || removingRef.current) {
      return;
    }
    removingRef.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const result = await call<{
        ok: boolean;
        mode: "deleted" | "archived";
        detail: string;
      }>(`/api/workspace/projects/${project.id}`, { method: "DELETE" });
      if (
        !result.ok ||
        result.body.ok !== true ||
        !["deleted", "archived"].includes(result.body.mode)
      ) {
        setMessage(
          lang === "ar"
            ? "تعذّر تأكيد إزالة المشروع. تحقق من حالته وحاول مجددًا."
            : "Could not confirm project removal. Check its status and retry."
        );
        return;
      }
      // Keep existing project and evidence on an archive or an ambiguous result.
      // Only a confirmed deletion removes the project locally.
      if (result.body.mode === "deleted") {
        setProjects((current) =>
          current.filter((item) => item.id !== project.id)
        );
        if (selected === project.id) {
          setSelected(null);
          setDetail(null);
        }
      }
      setMessage(
        result.body.mode === "archived"
          ? lang === "ar"
            ? "تمت أرشفة المشروع والاحتفاظ بسجل التنفيذ."
            : "Project archived; execution history preserved."
          : lang === "ar"
            ? "تم حذف المشروع."
            : "Project deleted."
      );
      try {
        await loadProjects();
        if (result.body.mode === "archived" && selected === project.id) {
          await loadDetail(project.id);
        }
      } catch {
        setMessage(
          lang === "ar"
            ? "تمت العملية، لكن تعذّر تحديث القائمة. أعد تحميل الصفحة."
            : "Operation completed, but the list could not refresh. Reload the page."
        );
      }
    } catch {
      setMessage(
        lang === "ar"
          ? "تعذّر تأكيد إزالة المشروع. تحقق من حالته وحاول مجددًا."
          : "Could not confirm project removal. Check its status and retry."
      );
    } finally {
      removingRef.current = false;
      setBusy(false);
    }
  };

  const assign = async (agentId: string) => {
    if (!selected) {
      return;
    }
    setBusy(true);
    const result = await call<{ agents: Agent[] }>(
      `/api/workspace/projects/${selected}/agents`,
      {
        method: "POST",
        body: JSON.stringify({ agentId }),
      }
    );
    setBusy(false);
    setMessage(result.ok ? null : (result.body.error ?? "could_not_assign"));
    await loadDetail(selected);
  };

  const unassigned = agents.filter(
    (agent) => !detail?.agents.some((assigned) => assigned.id === agent.id)
  );

  return (
    <div className="flex flex-col gap-4">
      {canManage ? (
        <section className="rounded-lg border border-black/10 p-3 dark:border-white/15">
          <h2 className="mb-2 text-sm font-semibold">
            مشروع جديد / New project
          </h2>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              aria-label="Project name"
              className="w-full rounded-md border border-black/15 px-3 py-2 text-sm dark:border-white/20 dark:bg-transparent"
              onChange={(event) => setName(event.target.value)}
              placeholder="اسم المشروع / Project name"
              value={name}
            />
            <input
              aria-label="Project summary"
              className="w-full rounded-md border border-black/15 px-3 py-2 text-sm dark:border-white/20 dark:bg-transparent"
              onChange={(event) => setSummary(event.target.value)}
              placeholder="وصف قصير / Short summary"
              value={summary}
            />
            <button
              className="rounded-md bg-[#2E86AB] px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
              disabled={busy || name.trim().length < 2}
              onClick={create}
              type="button"
            >
              إنشاء / Create
            </button>
          </div>
        </section>
      ) : null}

      {message ? <p className="text-xs text-amber-600">{message}</p> : null}

      <section className="rounded-lg border border-black/10 p-3 dark:border-white/15">
        <h2 className="mb-2 text-sm font-semibold">
          المشاريع / Projects ({projects.length})
        </h2>
        {loading ? <p className="text-xs opacity-60">…</p> : null}
        {!loading && workspaceQrId(qrHash, "project") && !qrProjectId ? (
          <p className="text-sm" role="status">
            {lang === "ar"
              ? "المشروع غير متاح في مساحة العمل الحالية."
              : "This project is not available in the current workspace."}
          </p>
        ) : null}

        {!loading && projects.length === 0 ? (
          <p className="text-xs opacity-60">
            لا توجد مشاريع بعد / No projects yet.
          </p>
        ) : null}
        <ul className="flex flex-col gap-2">
          {projects.map((project) => (
            <li
              className="flex flex-col gap-2 rounded-md border border-black/10 p-2 dark:border-white/10"
              id={`project-${project.id}`}
              key={project.id}
            >
              <button
                className="text-start"
                onClick={() => setSelected(project.id)}
                type="button"
              >
                <span className="block text-sm font-medium">
                  {project.name}
                </span>
                <span className="block text-xs opacity-60">
                  {project.status}
                  {project.summary ? ` · ${project.summary}` : ""}
                </span>
              </button>
              {workspaceQrLink("project", project.id) ? (
                <QrLink
                  href={workspaceQrLink("project", project.id) ?? ""}
                  lang={lang}
                />
              ) : null}
              {canManage ? (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap gap-3 text-xs">
                    <Dialog
                      onOpenChange={(open) =>
                        setRenaming(open ? project.id : null)
                      }
                      open={renaming === project.id}
                    >
                      <DialogTrigger asChild>
                        <button
                          className="underline"
                          disabled={busy}
                          type="button"
                        >
                          تعديل / Rename
                        </button>
                      </DialogTrigger>
                      <DialogContent dir={lang === "ar" ? "rtl" : "ltr"}>
                        <DialogHeader>
                          <DialogTitle>
                            {lang === "ar"
                              ? "تعديل اسم المشروع"
                              : "Rename project"}
                          </DialogTitle>
                          <DialogDescription>{project.name}</DialogDescription>
                        </DialogHeader>
                        <form
                          className="grid gap-4"
                          onSubmit={(event) => {
                            event.preventDefault();
                            const next = new FormData(event.currentTarget).get(
                              "name"
                            );
                            if (typeof next === "string") {
                              rename(project, next.trim());
                            }
                          }}
                        >
                          <input
                            aria-label={
                              lang === "ar" ? "الاسم الجديد" : "New name"
                            }
                            className="rounded-md border bg-transparent px-3 py-2 text-sm"
                            defaultValue={project.name}
                            maxLength={200}
                            minLength={2}
                            name="name"
                            required
                          />
                          <DialogFooter>
                            <DialogClose asChild>
                              <Button type="button" variant="outline">
                                {lang === "ar" ? "إلغاء" : "Cancel"}
                              </Button>
                            </DialogClose>
                            <Button disabled={busy} type="submit">
                              {lang === "ar" ? "حفظ" : "Save"}
                            </Button>
                          </DialogFooter>
                        </form>
                      </DialogContent>
                    </Dialog>
                    <button
                      className="underline"
                      disabled={busy}
                      onClick={() => togglePause(project)}
                      type="button"
                    >
                      {project.status === "paused"
                        ? "استئناف / Resume"
                        : "إيقاف / Pause"}
                    </button>
                  </div>
                  <div className="border-t pt-2">
                    <ConfirmDestructiveAction
                      confirmLabel={
                        lang === "ar" ? "إزالة المشروع" : "Remove project"
                      }
                      description={
                        lang === "ar"
                          ? "سيُحذف المشروع الفارغ، أو يُؤرشف المشروع الذي يحتوي على أعمال مع الاحتفاظ بسجل التنفيذ."
                          : "An empty project is deleted; a project with work is archived and its execution history is preserved."
                      }
                      disabled={busy}
                      lang={lang}
                      onConfirm={() => {
                        remove(project);
                      }}
                      title={
                        lang === "ar"
                          ? `تأكيد إزالة ${project.name}`
                          : `Remove ${project.name}?`
                      }
                    >
                      <Button disabled={busy} size="sm" variant="destructive">
                        {lang === "ar" ? "إزالة" : "Remove"}
                      </Button>
                    </ConfirmDestructiveAction>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      {detail ? (
        <section className="flex flex-col gap-3 rounded-lg border border-black/10 p-3 dark:border-white/15">
          <h2 className="text-sm font-semibold">
            {detail.project.name}{" "}
            <span className="text-xs opacity-60">
              ({detail.project.status})
            </span>
          </h2>

          <div>
            <h3 className="mb-1 text-xs font-semibold opacity-70">
              الوكلاء / Agents ({detail.agents.length})
            </h3>
            <ul className="flex flex-col gap-1 text-xs">
              {detail.agents.map((agent) => (
                <li key={agent.id}>
                  {agent.displayName} · {agent.role} · {agent.status} ·{" "}
                  {Array.isArray(agent.allowedTools)
                    ? `${agent.allowedTools.length} أداة / tool(s)`
                    : "كل الأدوات (قديم) / all tools (legacy)"}
                </li>
              ))}
              {detail.agents.length === 0 ? (
                <li className="opacity-60">
                  لا وكيل مرتبط / No agent assigned.
                </li>
              ) : null}
            </ul>
            {canManage && unassigned.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {unassigned.map((agent) => (
                  <button
                    className="rounded border border-black/15 px-2 py-1 text-xs dark:border-white/20"
                    disabled={busy}
                    key={agent.id}
                    onClick={() => assign(agent.id)}
                    type="button"
                  >
                    إسناد {agent.displayName} / Assign
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div>
            <h3 className="mb-1 text-xs font-semibold opacity-70">
              المهام / Tasks ({detail.tasks.length})
            </h3>
            <ul className="flex flex-col gap-1 text-xs">
              {detail.tasks.map((task) => (
                <li key={task.id}>
                  {task.status} · {task.title}
                  {task.approvalRequired
                    ? " · يحتاج موافقة / approval required"
                    : ""}
                </li>
              ))}
              {detail.tasks.length === 0 ? (
                <li className="opacity-60">لا مهام بعد / No tasks yet.</li>
              ) : null}
            </ul>
          </div>

          <div>
            <h3 className="mb-1 text-xs font-semibold opacity-70">
              سجل التنفيذ / Execution evidence ({detail.executions.length})
            </h3>
            <ul className="flex flex-col gap-1 text-xs">
              {detail.executions.map((execution) => (
                <li key={execution.id}>
                  <span className="font-medium">{execution.status}</span> ·{" "}
                  {execution.tool ?? "—"}
                  {execution.error
                    ? ` · خطأ / error: ${execution.error}`
                    : execution.resultSummary
                      ? ` · ${execution.resultSummary.slice(0, 180)}`
                      : ""}
                </li>
              ))}
              {detail.executions.length === 0 ? (
                <li className="opacity-60">
                  لا تنفيذ مسجّل بعد / Nothing has executed yet.
                </li>
              ) : null}
            </ul>
          </div>

          <div>
            <h3 className="mb-1 text-xs font-semibold opacity-70">
              المستندات / Documents ({detail.documents?.length ?? 0})
            </h3>
            <ul className="flex flex-col gap-1 text-xs">
              {(detail.documents ?? []).map((document) => (
                <li
                  className="flex flex-wrap items-center gap-2"
                  key={document.id}
                >
                  <a
                    className="font-medium underline"
                    href={`/workspace/documents/${document.id}`}
                  >
                    {document.title}
                  </a>
                  <span className="opacity-60">
                    {new Date(document.createdAt).toLocaleDateString("ar-AE")} ·{" "}
                    {document.bytes} حرف
                  </span>
                  <a
                    className="rounded border border-white/20 px-2 py-0.5"
                    href={`/api/workspace/documents/${document.id}?download=1`}
                  >
                    تنزيل / Download
                  </a>
                </li>
              ))}
              {detail.documents?.length ? null : (
                <li className="opacity-60">
                  لا مستندات بعد / No documents yet.
                </li>
              )}
            </ul>
          </div>

          <div>
            <h3 className="mb-1 text-xs font-semibold opacity-70">
              الجداول / Schedules ({detail.schedules.length})
            </h3>
            <ul className="flex flex-col gap-1 text-xs">
              {detail.schedules.map((schedule) => (
                <li key={schedule.id}>
                  {schedule.enabled ? "مفعّل / active" : "متوقف / paused"} ·{" "}
                  {schedule.title} · {schedule.cronExpression}
                </li>
              ))}
              {detail.schedules.length === 0 ? (
                <li className="opacity-60">
                  لا جداول مرتبطة / No schedules attached.
                </li>
              ) : null}
            </ul>
          </div>
        </section>
      ) : null}
    </div>
  );
}
