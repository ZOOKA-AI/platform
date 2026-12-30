"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AgentRequestPanel } from "@/components/agent/agent-request-panel";
import { QrLink } from "@/components/qr/qr-link";
import { runTaskTitle, runToolFor, templateOf } from "@/lib/agents/agent-run";
import type { AgentTemplate } from "@/lib/agents/agent-templates";
import type { Lang } from "@/lib/i18n";
import {
  resolveWorkspaceQrId,
  workspaceQrId,
  workspaceQrLink,
} from "@/lib/qr/workspace-links";

interface Agent {
  id: string;
  slug: string;
  displayName: string;
  role: string;
  status: string;
  environment: string;
  scopes: string[];
  updateWithoutApproval: boolean;
  deleteWithoutApproval: boolean;
  sendMessagesWithoutApproval: boolean;
  spendWithoutApproval: false;
  modelProvider: string | null;
  modelId: string | null;
  allowedTools?: string[] | null;
  instructions: string | null;
  system?: boolean;
}

interface ToolEntry {
  id: string;
  summary: string;
  writes: boolean;
}
interface ProviderEntry {
  id: string;
  credentials: { ok: boolean; reason?: string };
}
interface HistoryRow {
  id: string;
  title: string;
  status: string;
  createdAt: string;
}

const STATUS_AR: Record<string, string> = {
  pending: "في الانتظار",
  in_progress: "قيد التنفيذ",
  completed: "تم",
  failed: "فشل",
  blocked: "متوقف",
};

/**
 * The Agents page.
 *
 * Ready-made agents come first, added in one tap with the right tools. Each agent card has one
 * main button (Run, Set up, or Turn on) and everything else in a menu. The platform's own test
 * and probe identities stay out of the default view; an owner can show them. Permissions keep
 * the platform defaults: deletes, messages in the user's name and spending wait for approval.
 */
export function AgentManager({
  canManage,
  displayedOrganizationId,
  lang,
}: {
  canManage: boolean;
  displayedOrganizationId: string;
  lang: Lang;
}) {
  const ar = lang === "ar";
  const t = useCallback(
    (arText: string, enText: string) => (ar ? arText : enText),
    [ar]
  );

  const [agents, setAgents] = useState<Agent[]>([]);
  const [tools, setTools] = useState<ToolEntry[]>([]);
  const [providers, setProviders] = useState<ProviderEntry[]>([]);
  const [templates, setTemplates] = useState<AgentTemplate[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showSystem, setShowSystem] = useState(false);
  const [qrHash, setQrHash] = useState("");

  const [editing, setEditing] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, HistoryRow[]>>({});
  const [openHistory, setOpenHistory] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState("");
  const [issuedKey, setIssuedKey] = useState<{
    slug: string;
    key: string;
  } | null>(null);
  const [templateLinks, setTemplateLinks] = useState<Record<string, string>>(
    {}
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/agents/registry", {
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(`load failed (${response.status})`);
      }
      const body = await response.json();
      setAgents(body.agents ?? []);
      setTools(body.tools ?? []);
      setProviders(body.providers ?? []);
      setTemplates(body.templates ?? []);
      setError(null);
    } catch {
      setError(
        t(
          "تعذر تحميل الوكلاء. حدّث الصفحة.",
          "Could not load agents. Refresh the page."
        )
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const visible = useMemo(
    () => agents.filter((agent) => showSystem || !agent.system),
    [agents, showSystem]
  );
  const systemCount = agents.filter((agent) => agent.system).length;
  useEffect(() => {
    const read = () => setQrHash(window.location.hash);
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const qrAgentId = resolveWorkspaceQrId(
    qrHash,
    "agent",
    visible.filter((agent) => !agent.system)
  );
  useEffect(() => {
    if (qrAgentId) {
      document
        .getElementById(`agent-${qrAgentId}`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [qrAgentId]);

  const note = (agentId: string, text: string) =>
    setNotes((current) => ({ ...current, [agentId]: text }));

  async function addFromTemplate(template: AgentTemplate) {
    setBusy(`template:${template.id}`);
    try {
      const response = await fetch("/api/agents/registry/from-template", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          templateId: template.id,
          displayName: ar ? template.name.ar : template.name.en,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.ok) {
        setError(
          response.status === 403
            ? t(
                "إضافة الوكلاء لمالك المساحة أو مديرها.",
                "Only an owner or admin can add agents."
              )
            : t("تعذرت إضافة الوكيل.", "Could not add the agent.")
        );
        return;
      }
      setError(null);
      await load();
      note(
        body.agent.id,
        t("اتضاف وجاهز. اضغط تشغيل.", "Added and ready. Press Run.")
      );
    } finally {
      setBusy(null);
    }
  }

  async function run(agent: Agent) {
    const tool = runToolFor(agent);
    if (!tool) {
      return;
    }
    setBusy(agent.id);
    note(agent.id, t("بيشتغل…", "Running…"));
    try {
      const created = await fetch("/api/agents/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          displayedOrganizationId,
          title: runTaskTitle(agent, tool),
          instruction:
            agent.instructions?.trim() ||
            `Run ${tool} for ${agent.displayName}.`,
          ownerAgentId: agent.id,
        }),
      });
      if (!created.ok) {
        const body = await created.json().catch(() => ({}));
        note(
          agent.id,
          body?.error === "workspace_selection_changed"
            ? t(
                "تغيرت مساحة العمل. حدّث الصفحة قبل المتابعة.",
                "Workspace changed. Refresh before continuing."
              )
            : body?.reason === "emergency_stop_active"
              ? t(
                  "الإيقاف الطارئ مفعّل، مفيش حاجة بتشتغل.",
                  "Emergency stop is on; nothing runs."
                )
              : t("تعذر إنشاء المهمة.", "Could not create the task.")
        );
        return;
      }
      const ran = await fetch("/api/agents/queue/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ limit: 1, displayedOrganizationId }),
      });
      const body = await ran.json().catch(() => ({}));
      const result = body.result ?? {};
      if (body?.error === "workspace_selection_changed") {
        note(
          agent.id,
          t(
            "تم حفظ المهمة في المساحة الأصلية. تغيرت مساحة العمل؛ حدّث الصفحة.",
            "Task queued in its original workspace. Workspace changed; refresh."
          )
        );
      } else if (!ran.ok) {
        note(
          agent.id,
          t(
            "المهمة في الطابور، وتعذر تشغيلها الآن.",
            "Queued, but it could not run now."
          )
        );
      } else if (result.succeeded > 0) {
        note(agent.id, t("خلص بنجاح. شوف السجل.", "Finished. See history."));
      } else if (result.failed > 0) {
        note(
          agent.id,
          t(
            "اشتغل ووقف بخطأ. شوف السجل للسبب.",
            "Ran and failed. See history for why."
          )
        );
      } else {
        note(
          agent.id,
          t(
            "المهمة في الطابور وهتشتغل في الدور الجاي.",
            "Queued; it runs in the next pass."
          )
        );
      }
      setHistory((current) => {
        const next = { ...current };
        delete next[agent.id];
        return next;
      });
      if (openHistory === agent.id) {
        setOpenHistory(null);
      }
    } finally {
      setBusy(null);
    }
  }

  async function create() {
    setBusy("create");
    try {
      const slug = newName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 60);
      const response = await fetch("/api/agents/registry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: slug.length >= 2 ? slug : `agent-${Date.now().toString(36)}`,
          displayName: newName,
          role: newRole || "worker",
        }),
      });
      const body = await response.json();
      if (!response.ok) {
        setError(
          typeof body.reason === "string"
            ? body.reason
            : (body.error ?? t("تعذر الإنشاء.", "Could not create."))
        );
        return;
      }
      // The key exists in plain text exactly once, in this response.
      setIssuedKey({ slug, key: typeof body.key === "string" ? body.key : "" });
      setNewName("");
      setNewRole("");
      await load();
      if (body.agent?.id) {
        setEditing(body.agent.id);
      }
    } finally {
      setBusy(null);
    }
  }

  async function save(agent: Agent, patch: Record<string, unknown>) {
    const response = await fetch("/api/agents/registry", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: agent.id, ...patch }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const reason = typeof body.reason === "string" ? body.reason : body.error;
      setError(
        reason === "cannot_disable_last_active_agent"
          ? t(
              "لازم يفضل وكيل واحد شغال على الأقل.",
              "At least one agent has to stay on."
            )
          : (reason ?? t("تعذر الحفظ.", "Could not save."))
      );
      return;
    }
    setError(null);
    setEditing(null);
    await load();
  }

  async function templateLink(agent: Agent, revoke: boolean) {
    setBusy(agent.id);
    try {
      const response = await fetch(
        `/api/agents/registry/${agent.id}/template`,
        { method: revoke ? "DELETE" : "POST" }
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok || (!revoke && typeof body.url !== "string")) {
        setError(
          t("تعذر تحديث رابط المشاركة.", "Could not update the share link.")
        );
        return;
      }
      setTemplateLinks((current) => {
        const next = { ...current };
        if (revoke) {
          delete next[agent.id];
        } else {
          next[agent.id] = body.url;
        }
        return next;
      });
      setError(null);
    } finally {
      setBusy(null);
    }
  }

  async function rotateKey(agent: Agent) {
    setBusy(agent.id);
    try {
      const response = await fetch("/api/agents/rotate-key", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: agent.id }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(t("تعذر إصدار مفتاح جديد.", "Could not issue a new key."));
        return;
      }
      setIssuedKey({
        slug: agent.slug,
        key: typeof body.key === "string" ? body.key : "",
      });
      setError(null);
    } finally {
      setBusy(null);
    }
  }

  async function showHistory(agent: Agent) {
    if (openHistory === agent.id) {
      setOpenHistory(null);
      return;
    }
    setOpenHistory(agent.id);
    if (history[agent.id]) {
      return;
    }
    const response = await fetch(
      `/api/agents/tasks?ownerAgentId=${agent.id}&limit=10`,
      { cache: "no-store" }
    );
    if (!response.ok) {
      return;
    }
    const body = await response.json();
    setHistory((current) => ({ ...current, [agent.id]: body.tasks ?? [] }));
  }

  function primary(agent: Agent) {
    if (!canManage) {
      return null;
    }
    if (agent.status !== "active") {
      return {
        label: t("تشغيل الوكيل", "Turn on"),
        action: () => save(agent, { status: "active" }),
      };
    }
    if (!runToolFor(agent)) {
      return { label: t("جهّزه", "Set up"), action: () => setEditing(agent.id) };
    }
    return { label: t("تشغيل", "Run"), action: () => run(agent) };
  }

  const menuItem =
    "block w-full rounded px-3 py-2 text-start text-sm hover:bg-muted disabled:opacity-40";

  return (
    <div className="flex flex-col gap-6" dir={ar ? "rtl" : "ltr"}>
      {canManage && templates.length > 0 ? (
        <section>
          <h2 className="mb-1 text-base font-semibold">
            {t("وكلاء جاهزين", "Ready-made agents")}
          </h2>
          <p className="text-muted-foreground mb-3 text-sm">
            {t(
              "اضغط إضافة ويجيلك الوكيل بأدواته وتعليماته. أو اكتب في المحادثة: «اعملي وكيل يتابع النشر».",
              'Tap Add and the agent comes with its tools and instructions. Or ask in chat: "make me an agent that watches deploys".'
            )}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {templates.map((template) => (
              <div
                className="flex items-start gap-3 rounded-xl border p-3"
                key={template.id}
              >
                <span aria-hidden className="text-2xl leading-none">
                  {template.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {ar ? template.name.ar : template.name.en}
                  </p>
                  <p className="text-muted-foreground mt-0.5 text-xs">
                    {ar ? template.description.ar : template.description.en}
                  </p>
                </div>
                <button
                  className="bg-primary text-primary-foreground shrink-0 rounded-lg px-3 py-1.5 text-xs disabled:opacity-40"
                  disabled={busy !== null}
                  onClick={() => addFromTemplate(template)}
                  type="button"
                >
                  {busy === `template:${template.id}`
                    ? t("جاري…", "Adding…")
                    : t("إضافة", "Add")}
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {error ? (
        <p
          className="rounded-lg bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      {issuedKey ? (
        <div className="rounded-lg bg-amber-50 p-3 text-xs dark:bg-amber-950">
          <p className="font-semibold">
            {t(
              "انسخ المفتاح ده دلوقتي، مش هيظهر تاني.",
              "Copy this key now. It is never shown again."
            )}
          </p>
          <code className="mt-1 block break-all" dir="ltr">
            {issuedKey.key || t("(لم يرجع مفتاح)", "(key not returned)")}
          </code>
          <button
            className="mt-2 underline"
            onClick={() => setIssuedKey(null)}
            type="button"
          >
            {t("تم، أخفيه", "Done, hide it")}
          </button>
        </div>
      ) : null}

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">
            {t("وكلائي", "My agents")} ({visible.length})
          </h2>
          {canManage && systemCount > 0 ? (
            <label className="text-muted-foreground flex items-center gap-2 text-xs">
              <input
                checked={showSystem}
                onChange={(event) => setShowSystem(event.target.checked)}
                type="checkbox"
              />
              {t(
                `إظهار وكلاء النظام (${systemCount})`,
                `Show system agents (${systemCount})`
              )}
            </label>
          ) : null}
        </div>

        {loading ? (
          <p className="text-sm">{t("جاري التحميل…", "Loading…")}</p>
        ) : null}
        {!loading && !error && workspaceQrId(qrHash, "agent") && !qrAgentId ? (
          <p className="text-sm" role="status">
            {t(
              "الوكيل غير متاح داخل مساحة العمل الحالية.",
              "This agent is not available in the current workspace."
            )}
          </p>
        ) : null}
        {!loading && visible.length === 0 ? (
          <p className="text-muted-foreground rounded-xl border border-dashed p-4 text-center text-sm">
            {t(
              "لسه مفيش وكلاء. ابدأ بوكيل جاهز من فوق.",
              "No agents yet. Start with a ready-made one above."
            )}
          </p>
        ) : null}

        <ul className="flex flex-col gap-3">
          {visible.map((agent) => {
            const template = templateOf(agent);
            const main = primary(agent);
            const toolCount = Array.isArray(agent.allowedTools)
              ? agent.allowedTools.length
              : null;
            const active = agent.status === "active";
            const qrHref = agent.system
              ? null
              : workspaceQrLink("agent", agent.id);
            return (
              <li
                className={`rounded-xl border p-3 ${qrAgentId === agent.id ? "ring-ring ring-2" : ""}`}
                id={`agent-${agent.id}`}
                key={agent.id}
              >
                <div className="flex items-start gap-3">
                  <span aria-hidden className="text-2xl leading-none">
                    {template?.icon ?? "🤖"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {agent.displayName}
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] ${
                          active
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {active ? t("شغال", "On") : t("متوقف", "Off")}
                      </span>
                      {agent.system ? (
                        <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px]">
                          {t("نظام", "System")}
                        </span>
                      ) : null}
                    </p>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {template
                        ? ar
                          ? template.description.ar
                          : template.description.en
                        : toolCount === null
                          ? t(
                              "كل الأدوات (إعداد قديم)",
                              "All tools (older setup)"
                            )
                          : toolCount === 0
                            ? t(
                                "مفيش أدوات لسه، جهّزه علشان يشتغل.",
                                "No tools yet; set it up to run it."
                              )
                            : t(
                                `${toolCount} أداة`,
                                `${toolCount} tool${toolCount === 1 ? "" : "s"}`
                              )}
                    </p>
                    {notes[agent.id] ? (
                      <p className="mt-1 text-xs">{notes[agent.id]}</p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {main ? (
                      <button
                        className="bg-primary text-primary-foreground rounded-lg px-3 py-1.5 text-xs disabled:opacity-40"
                        disabled={busy !== null}
                        onClick={main.action}
                        type="button"
                      >
                        {busy === agent.id
                          ? t("جاري…", "Working…")
                          : main.label}
                      </button>
                    ) : null}
                    <details className="relative">
                      <summary
                        aria-label={t("خيارات أكثر", "More options")}
                        className="cursor-pointer list-none rounded-lg border px-2 py-1 text-xs"
                      >
                        ⋯
                      </summary>
                      <div className="bg-background absolute end-0 z-20 mt-1 w-52 rounded-lg border p-1 shadow-lg">
                        <button
                          className={menuItem}
                          onClick={() => showHistory(agent)}
                          type="button"
                        >
                          {openHistory === agent.id
                            ? t("إخفاء السجل", "Hide history")
                            : t("السجل", "History")}
                        </button>
                        {canManage ? (
                          <>
                            <button
                              className={menuItem}
                              onClick={() =>
                                setEditing(
                                  editing === agent.id ? null : agent.id
                                )
                              }
                              type="button"
                            >
                              {t("تعديل", "Edit")}
                            </button>
                            <button
                              className={menuItem}
                              onClick={() =>
                                save(agent, {
                                  status: active ? "disabled" : "active",
                                })
                              }
                              type="button"
                            >
                              {active
                                ? t("إيقاف", "Turn off")
                                : t("تشغيل الوكيل", "Turn on")}
                            </button>
                            <button
                              className={menuItem}
                              disabled={busy !== null}
                              onClick={() => rotateKey(agent)}
                              type="button"
                            >
                              {t(
                                "مفتاح جديد (لمشغل خارجي)",
                                "New key (outside runner)"
                              )}
                            </button>
                            <button
                              className={menuItem}
                              disabled={busy !== null}
                              onClick={() =>
                                templateLink(
                                  agent,
                                  Boolean(templateLinks[agent.id])
                                )
                              }
                              type="button"
                            >
                              {templateLinks[agent.id]
                                ? t("إلغاء رابط المشاركة", "Revoke share link")
                                : t("رابط مشاركة كقالب", "Share as template")}
                            </button>
                          </>
                        ) : null}
                      </div>
                    </details>
                  </div>
                </div>

                {canManage && active && !agent.system && runToolFor(agent) ? (
                  <div className="mt-2">
                    <AgentRequestPanel
                      agentId={agent.id}
                      key={agent.id}
                      lang={lang}
                    />
                  </div>
                ) : null}
                {qrHref ? (
                  <div className="mt-2">
                    <QrLink href={qrHref} lang={lang} />
                  </div>
                ) : null}
                {templateLinks[agent.id] ? (
                  <p className="mt-2 border-t pt-2 text-xs break-all" dir="ltr">
                    <a className="underline" href={templateLinks[agent.id]}>
                      {templateLinks[agent.id]}
                    </a>
                  </p>
                ) : null}

                {openHistory === agent.id ? (
                  <div className="mt-2 border-t pt-2">
                    {(history[agent.id] ?? []).length === 0 ? (
                      <p className="text-muted-foreground text-xs">
                        {t("لسه ماشتغلش.", "Nothing has run yet.")}
                      </p>
                    ) : (
                      <ul className="flex flex-col gap-1">
                        {(history[agent.id] ?? []).map((row) => (
                          <li
                            className="flex justify-between gap-2 text-xs"
                            key={row.id}
                          >
                            <span className="truncate">{row.title}</span>
                            <span>
                              {ar
                                ? (STATUS_AR[row.status] ?? row.status)
                                : row.status}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}

                {editing === agent.id ? (
                  <AgentEditor
                    agent={agent}
                    lang={lang}
                    onCancel={() => setEditing(null)}
                    onSave={(patch) => save(agent, patch)}
                    providers={providers}
                    tools={tools}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      {canManage ? (
        <details className="rounded-xl border p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {t("وكيل مخصص", "Custom agent")}
          </summary>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              className="rounded-lg border px-3 py-2 text-sm"
              onChange={(event) => setNewName(event.target.value)}
              placeholder={t("الاسم", "Name")}
              value={newName}
            />
            <input
              className="rounded-lg border px-3 py-2 text-sm"
              onChange={(event) => setNewRole(event.target.value)}
              placeholder={t("الدور، مثلاً باحث", "Role, e.g. researcher")}
              value={newRole}
            />
            <button
              className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm disabled:opacity-40"
              disabled={busy !== null || newName.trim().length < 2}
              onClick={create}
              type="button"
            >
              {t("إنشاء", "Create")}
            </button>
          </div>
        </details>
      ) : null}
    </div>
  );
}

function AgentEditor({
  agent,
  tools,
  providers,
  lang,
  onCancel,
  onSave,
}: {
  agent: Agent;
  tools: ToolEntry[];
  providers: ProviderEntry[];
  lang: Lang;
  onCancel: () => void;
  onSave: (patch: Record<string, unknown>) => void;
}) {
  const ar = lang === "ar";
  const t = (arText: string, enText: string) => (ar ? arText : enText);
  const [name, setName] = useState(agent.displayName);
  const [instructions, setInstructions] = useState(agent.instructions ?? "");
  const [provider, setProvider] = useState(agent.modelProvider ?? "");
  const [modelId, setModelId] = useState(agent.modelId ?? "");
  const [updateWithoutApproval, setUpdateWithoutApproval] = useState(
    agent.updateWithoutApproval ?? true
  );
  const [deleteWithoutApproval, setDeleteWithoutApproval] = useState(
    agent.deleteWithoutApproval ?? false
  );
  const [sendMessagesWithoutApproval, setSendMessagesWithoutApproval] =
    useState(agent.sendMessagesWithoutApproval ?? false);
  // An omitted or null list is the legacy state: not restricted, still reaching every tool.
  const [restricted, setRestricted] = useState(
    Array.isArray(agent.allowedTools)
  );
  const [selected, setSelected] = useState<string[]>(agent.allowedTools ?? []);

  const credential = providers.find(
    (entry) => entry.id === provider
  )?.credentials;

  return (
    <div className="mt-3 flex flex-col gap-3 border-t pt-3 text-xs">
      <label className="flex flex-col gap-1">
        {t("الاسم", "Name")}
        <input
          className="rounded-lg border px-2 py-1.5"
          onChange={(event) => setName(event.target.value)}
          value={name}
        />
      </label>
      <label className="flex flex-col gap-1">
        {t("التعليمات", "Instructions")}
        <textarea
          className="rounded-lg border px-2 py-1.5"
          onChange={(event) => setInstructions(event.target.value)}
          placeholder={t(
            "الوكيل يعمل إيه وإزاي",
            "What this agent does and how"
          )}
          rows={3}
          value={instructions}
        />
      </label>

      <label className="flex items-center gap-2">
        <input
          checked={restricted}
          onChange={(event) => setRestricted(event.target.checked)}
          type="checkbox"
        />
        {t("حدد أدوات الوكيل", "Choose this agent's tools")}
      </label>

      {restricted ? (
        <div className="flex max-h-60 flex-col gap-1 overflow-y-auto rounded-lg border p-2">
          {tools.map((tool) => (
            <label className="flex items-start gap-2" key={tool.id}>
              <input
                checked={selected.includes(tool.id)}
                onChange={(event) =>
                  setSelected((current) =>
                    event.target.checked
                      ? [...current, tool.id]
                      : current.filter((id) => id !== tool.id)
                  )
                }
                type="checkbox"
              />
              <span>
                {tool.summary}{" "}
                <code className="opacity-60" dir="ltr">
                  {tool.id}
                </code>
              </span>
            </label>
          ))}
        </div>
      ) : null}

      <details>
        <summary className="cursor-pointer">
          {t("النموذج (متقدم)", "Model (advanced)")}
        </summary>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select
            aria-label={t("مزود النموذج", "Model provider")}
            className="rounded-lg border px-2 py-1"
            onChange={(event) => setProvider(event.target.value)}
            value={provider}
          >
            <option value="">{t("الافتراضي", "Default")}</option>
            {providers.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.id}
                {entry.credentials.ok
                  ? ""
                  : t(" (بدون مفتاح)", " (no credential)")}
              </option>
            ))}
          </select>
          <input
            aria-label={t("معرف النموذج", "Model id")}
            className="rounded-lg border px-2 py-1"
            dir="ltr"
            onChange={(event) => setModelId(event.target.value)}
            placeholder={t("معرف النموذج", "Model id")}
            value={modelId}
          />
          {provider ? (
            <span
              className={credential?.ok ? "text-emerald-700" : "text-amber-700"}
            >
              {credential?.ok
                ? t("المفتاح موجود", "credential present")
                : t("المفتاح ناقص", "credential missing")}
            </span>
          ) : null}
        </div>
      </details>

      <section className="flex flex-col gap-2 rounded-lg border p-3">
        <h3 className="font-semibold">{t("الصلاحيات", "Permissions")}</h3>
        <label className="flex items-center gap-2">
          <input
            checked={updateWithoutApproval}
            onChange={(event) => setUpdateWithoutApproval(event.target.checked)}
            type="checkbox"
          />
          {t(
            "التعديل داخل المساحة من غير موافقة",
            "Update inside the workspace without approval"
          )}
        </label>
        <label className="flex items-center gap-2">
          <input
            checked={deleteWithoutApproval}
            onChange={(event) => setDeleteWithoutApproval(event.target.checked)}
            type="checkbox"
          />
          {t("الحذف من غير موافقة", "Delete without approval")}
        </label>
        <label className="flex items-center gap-2">
          <input
            checked={sendMessagesWithoutApproval}
            onChange={(event) =>
              setSendMessagesWithoutApproval(event.target.checked)
            }
            type="checkbox"
          />
          {t(
            "إرسال رسائل باسمك من غير موافقة",
            "Send messages in your name without approval"
          )}
        </label>
        <label className="flex items-center gap-2 opacity-70">
          <input checked={false} disabled type="checkbox" />
          {t("الصرف دايماً بموافقتك", "Spending always waits for your approval")}
        </label>
      </section>

      <div className="flex gap-2">
        <button
          className="bg-primary text-primary-foreground rounded-lg px-3 py-1.5 disabled:opacity-40"
          disabled={restricted && selected.length === 0}
          onClick={() =>
            onSave({
              displayName: name,
              instructions: instructions.trim() === "" ? null : instructions,
              modelProvider: provider === "" ? null : provider,
              modelId: provider === "" ? null : modelId,
              allowedTools: restricted ? selected : null,
              updateWithoutApproval,
              deleteWithoutApproval,
              sendMessagesWithoutApproval,
            })
          }
          type="button"
        >
          {t("حفظ", "Save")}
        </button>
        <button
          className="rounded-lg border px-3 py-1.5"
          onClick={onCancel}
          type="button"
        >
          {t("إلغاء", "Cancel")}
        </button>
      </div>
    </div>
  );
}
