import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { OrganizationRole } from "@/app/(auth)/auth";
import {
  createTask,
  ensureAuditAgent,
  ensureInspectorAgent,
} from "@/lib/agents/command-center";
import {
  EMERGENCY_RESUME,
  EMERGENCY_STOP,
  isEmergencyStopped,
  recordEmergency,
} from "@/lib/agents/emergency";
import { requirePlatformRole } from "@/lib/auth/platform-role";
import type { PlatformRoleName } from "@/lib/auth/platform-role-policy";
import { publishPost } from "@/lib/blog/store";
import {
  appendAgentMessage,
  finishMediaJob,
  getAgentHistory,
  getWorkspaceBilling,
  reserveGatewayImage,
} from "@/lib/db/queries";
import { runInTenantPhase } from "@/lib/db/tenant-client";
import {
  dubaiDate,
  EVOLUTION_TOOL,
  evolutionTaskTitle,
} from "@/lib/evolution/daily-cycle";
import { ensureEvolutionProject } from "@/lib/evolution/project";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { isGoogleDriveConfigured } from "@/lib/integrations/google-drive/server";
import { getLiveIntegrationStatus } from "@/lib/integrations/live-status";
import {
  generateStoredImage,
  ImageGenerationDisabledError,
  ImageStageError,
  PAID_IMAGE_DISABLED_MESSAGE,
} from "@/lib/media/gateway-image";
import { getWorkspaceEntitlements } from "@/lib/saas/entitlements";
import { paidGenerationEnabled } from "@/lib/studio/paid-switch";

/**
 * Command layer for the workspace agent.
 *
 * A "command" is a single sentence or a structured call that maps to one
 * concrete action inside the workspace. Parsing is deterministic on purpose:
 * the same words always produce the same tool, so a customer can trust a
 * command and an operator can audit it without reading a model transcript.
 *
 * Security rules baked in here:
 * - every command runs inside the caller's workspace only;
 * - write commands declare a minimum role and are refused below it;
 * - parameters are validated by zod before any handler touches the database;
 * - the whole exchange is appended to AgentMessage, so nothing executes
 *   invisibly.
 */

export type CommandId =
  | "agents.evolve"
  | "agents.inspect"
  | "agents.audit"
  | "agents.stop"
  | "agents.resume"
  | "integrations.status"
  | "usage.status"
  | "memory.history"
  | "blog.create"
  | "image.generate";

interface CommandSpec {
  id: CommandId;
  titleAr: string;
  descriptionAr: string;
  minimumRole: OrganizationRole;
  minimumPlatformRole?: PlatformRoleName;
  schema: z.ZodTypeAny;
  patterns: RegExp[];
  example: string;
  requiresConfiguration: string[];
}

const ROLE_PRIORITY: Record<OrganizationRole, number> = {
  member: 0,
  admin: 1,
  owner: 2,
};

const blogParams = z.object({
  title: z.string().min(3).max(160),
  body: z.string().min(20).max(20_000),
  lang: z.enum(["ar", "en"]).optional(),
  status: z.enum(["draft", "published"]).optional(),
  keyword: z.string().max(120).optional(),
});

const imageParams = z.object({
  prompt: z.string().min(3).max(1000),
  cartoon: z.boolean().optional(),
});

const emptyParams = z.object({}).strict();

export const COMMANDS: CommandSpec[] = [
  // Owner control of the native engines. These queue real jobs for the persistent worker (#464) or
  // flip the workspace emergency stop; nothing here answers with text alone. Listed first so their
  // narrow patterns win over the broad status commands below.
  {
    id: "agents.evolve",
    titleAr: "دورة التطوير اليومية",
    descriptionAr:
      "يجدول دورة تطوير زوكا لنفسها (جمع الأعطال، اختيار تحسين، كتابة مواصفة واختبارات) على العامل الدائم.",
    minimumRole: "owner",
    minimumPlatformRole: "super_admin",
    schema: emptyParams,
    patterns: [
      /\bevolve\b/i,
      /evolution/i,
      /طو+ّ?ر نفسك/,
      /طوري نفسك/,
      /دورة التطوير/,
    ],
    example: "طوّر نفسك",
    requiresConfiguration: [],
  },
  {
    // Before agents.inspect: "افحص المنصة بالكامل" also contains "افحص المنصة", and the
    // full audit must never fall through to (or widen) the single-tool inspector.
    id: "agents.audit",
    titleAr: "فحص المنصة الشامل",
    descriptionAr:
      "يجدول فحصًا شاملًا للقراءة فقط (جاهزية مساحة العمل، النشر، المستودع، الموصّلات) على وكيل فحص مستقل ويرجع تقريرًا بالأدلة.",
    minimumRole: "admin",
    schema: emptyParams,
    patterns: [
      /افحص المنصة (بالكامل|كاملة|كلها)/,
      /فحص المنصة (الشامل|بالكامل|الكامل)/,
      /full platform audit/i,
      /audit the (whole|full|entire) platform/i,
    ],
    example: "افحص المنصة بالكامل",
    requiresConfiguration: [],
  },
  {
    id: "agents.inspect",
    titleAr: "فحص المنصة",
    descriptionAr:
      "يجدول فحص جاهزية مساحة العمل على العامل الدائم ويرجع تقريرًا بالأدلة.",
    minimumRole: "admin",
    schema: emptyParams,
    patterns: [
      /افحص المنصة/,
      /فحص المنصة/,
      /readiness/i,
      /inspect (the )?platform/i,
    ],
    example: "افحص المنصة",
    requiresConfiguration: [],
  },
  {
    id: "agents.resume",
    titleAr: "استئناف الوكلاء",
    descriptionAr:
      "يلغي إيقاف الطوارئ ويعيد تشغيل تنفيذ الوكلاء في مساحة العمل.",
    minimumRole: "owner",
    schema: emptyParams,
    patterns: [
      /resume agents/i,
      /استئناف الوكلاء/,
      /شغ+ّ?ل الوكلاء/,
      /(الغ[يى]|ألغ[يى]|إلغاء|بطّ?ل) إيقاف الطوارئ/,
    ],
    example: "استئناف الوكلاء",
    requiresConfiguration: [],
  },
  {
    id: "agents.stop",
    titleAr: "إيقاف الطوارئ",
    descriptionAr:
      "يوقف كل تنفيذ الوكلاء في مساحة العمل فورًا، بما فيها العمال الدائمون، بدون حذف أي شيء.",
    minimumRole: "owner",
    schema: emptyParams,
    patterns: [
      /emergency stop/i,
      /إيقاف (ال)?طوارئ/,
      /أوقف (كل )?الوكلاء/,
      /وقف (كل )?الوكلاء/,
    ],
    example: "إيقاف الطوارئ",
    requiresConfiguration: [],
  },
  {
    id: "integrations.status",
    titleAr: "حالة التكاملات",
    descriptionAr:
      "يفحص أي تكامل مربوط فعليًا وشغّال الآن، وأيه محتاج إعادة ربط.",
    minimumRole: "member",
    schema: emptyParams,
    patterns: [/integrations?/i, /تكامل/, /الربط/, /مربوط/],
    example: "حالة التكاملات",
    requiresConfiguration: [],
  },
  {
    id: "usage.status",
    titleAr: "الاستخدام والخطة",
    descriptionAr:
      "يعرض الخطة الحالية وعدد مرات تشغيل الوكيل والرسائل المستهلكة.",
    minimumRole: "member",
    schema: emptyParams,
    patterns: [/usage/i, /plan/i, /استهلاك/, /استخدام/, /الخطة/, /الاشتراك/],
    example: "الاستخدام",
    requiresConfiguration: [],
  },
  {
    id: "memory.history",
    titleAr: "سجل الوكيل",
    descriptionAr: "آخر عشرة تبادلات محفوظة بينك وبين الوكيل داخل مساحة العمل.",
    minimumRole: "member",
    schema: emptyParams,
    patterns: [/history/i, /memory/i, /سجل/, /ذاكرة/, /المحادثات/],
    example: "سجل المحادثات",
    requiresConfiguration: [],
  },
  {
    id: "blog.create",
    titleAr: "إنشاء مقال",
    descriptionAr: "ينشئ مقالًا في المدونة كمسودة أو منشورًا، مع slug تلقائي.",
    minimumRole: "admin",
    minimumPlatformRole: "super_admin",
    schema: blogParams,
    patterns: [/blog/i, /article/i, /مقال/, /تدوينة/],
    example: 'اكتب مقال "عنوان المقال" ونصه هنا',
    requiresConfiguration: [],
  },
  {
    id: "image.generate",
    titleAr: "توليد صورة",
    descriptionAr: "يولّد صورة بالذكاء الاصطناعي ويحفظها في تخزين مساحة العمل.",
    minimumRole: "admin",
    schema: imageParams,
    patterns: [/image/i, /picture/i, /صورة/, /ارسم/],
    example: "ارسم صورة لقطة تشرب قهوة",
    requiresConfiguration: ["BLOB_READ_WRITE_TOKEN", "AI_GATEWAY_API_KEY"],
  },
];

export function findCommand(id: string) {
  return COMMANDS.find((command) => command.id === id) ?? null;
}

function trimTo(value: string, max: number) {
  return value.trim().slice(0, max);
}

/** Extracts a title inside quotes plus the remaining body, for free-text use. */
export function parseBlogText(text: string) {
  const quoted =
    text.match(/["“”](.+?)["“”]/)?.[1] ??
    text.match(/«(.+?)»/)?.[1] ??
    text.match(/'(.+?)'/)?.[1];

  if (!quoted) {
    return null;
  }

  const title = quoted.trim();
  const body = (text.split(quoted)[1] ?? "")
    .replace(/^[\s"“”'»]+/, "")
    .replace(/[\s"“”'«]+$/, "")
    .trim();
  if (body.length < 20) {
    return null;
  }

  return {
    title: trimTo(title, 160),
    body: trimTo(body, 20_000),
    status: /^(?:انشر|publish)\s+/i.test(text.trim())
      ? ("published" as const)
      : ("draft" as const),
    lang: /[\u0600-\u06FF]/.test(body) ? ("ar" as const) : ("en" as const),
  };
}

export function parseImageText(text: string) {
  const quoted =
    text.match(/["“”](.+?)["“”]/)?.[1] ?? text.match(/«(.+?)»/)?.[1];
  const prompt = (
    quoted ?? text.replace(/^(ارسم|generate|image|صورة)/i, "")
  ).trim();
  if (prompt.length < 3) {
    return null;
  }
  return { prompt: trimTo(prompt, 1000), cartoon: /كرتون|cartoon/i.test(text) };
}

export type ParsedCommand =
  | { kind: "command"; spec: CommandSpec; params: unknown }
  | { kind: "needs_parameters"; spec: CommandSpec; missing: string[] }
  | { kind: "unknown" };

/** Deterministic intent match: no model call, no ambiguity. */
export function parseCommand(text: string): ParsedCommand {
  const value = text.trim();
  if (!value) {
    return { kind: "unknown" };
  }

  const spec = COMMANDS.find((command) =>
    command.patterns.some((pattern) => pattern.test(value))
  );
  if (!spec) {
    return { kind: "unknown" };
  }

  if (spec.id === "blog.create") {
    const params = parseBlogText(value);
    if (!params) {
      return { kind: "needs_parameters", spec, missing: ["title", "body"] };
    }
    return { kind: "command", spec, params };
  }

  if (spec.id === "image.generate") {
    const params = parseImageText(value);
    if (!params) {
      return { kind: "needs_parameters", spec, missing: ["prompt"] };
    }
    return { kind: "command", spec, params };
  }

  return { kind: "command", spec, params: {} };
}

export interface CommandResult {
  command: CommandId | null;
  ok: boolean;
  message: string;
  data?: unknown;
  queuedTask?: { taskId: string; projectId: string | null };
  error?:
    | "command_not_recognized"
    | "missing_parameters"
    | "invalid_parameters"
    | "forbidden_role"
    | "paid_disabled"
    | "daily_image_limit"
    | "image_storage_not_configured"
    | "handler_failed"
    | "emergency_stop"
    | "inspector_unavailable"
    | "audit_agent_unavailable";
}

export interface RunCommandInput {
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  text: string;
}

function conversationKey(organizationId: string, userId: string) {
  return `${organizationId}:${userId}`;
}

async function audit(input: RunCommandInput, result: CommandResult) {
  const key = conversationKey(input.organizationId, input.userId);
  try {
    await appendAgentMessage({
      organizationId: input.organizationId,
      userId: input.userId,
      conversationKey: key,
      role: "user",
      content: `/${result.command ?? "unknown"} ${input.text}`
        .trim()
        .slice(0, 4000),
    });
    await appendAgentMessage({
      organizationId: input.organizationId,
      userId: input.userId,
      conversationKey: key,
      role: "assistant",
      content: `${result.ok ? "ok" : "error"}: ${result.message}`.slice(
        0,
        4000
      ),
    });
  } catch {
    // Audit must never hide a result that already happened.
  }
}

interface PendingImageCommand {
  pendingImage: { jobId: string; prompt: string; cartoon: boolean };
}
interface PendingIntegrationStatusCommand {
  pendingIntegrationStatus: true;
}
type PreparedCommand =
  CommandResult | PendingImageCommand | PendingIntegrationStatusCommand;

function commandPhase<T>(input: RunCommandInput, work: () => Promise<T>) {
  return runInTenantPhase(
    { organizationId: input.organizationId, userId: input.userId },
    work
  );
}

/** Owns the transaction phases; callers must not wrap this in a tenant transaction. */
export async function runCommand(
  input: RunCommandInput
): Promise<CommandResult> {
  const parsed = parseCommand(input.text);
  let prepared: PreparedCommand;
  try {
    prepared = await commandPhase(input, () => prepareCommand(input, parsed));
  } catch (error) {
    // A failed admission COMMIT is not permission to contact the image provider.
    if (parsed.kind === "unknown" || parsed.spec.id !== "image.generate") {
      throw error;
    }
    return imageFailure(input, error, "admission");
  }
  let result: CommandResult;
  if ("pendingImage" in prepared) {
    result = await completeImageCommand(input, prepared.pendingImage);
  } else if ("pendingIntegrationStatus" in prepared) {
    result = await completeIntegrationStatusCommand(input);
  } else {
    return prepared;
  }
  // The result is already committed. A later audit failure must not erase it or
  // hide a completed operation from the caller.
  await commandPhase(input, () => audit(input, result)).catch(() => undefined);
  return result;
}

async function prepareCommand(
  input: RunCommandInput,
  parsed: ReturnType<typeof parseCommand>
): Promise<PreparedCommand> {
  if (parsed.kind === "unknown") {
    const listing = COMMANDS.map(
      (command) => `${command.id} — ${command.example}`
    ).join("\n");
    const result: CommandResult = {
      command: null,
      ok: false,
      error: "command_not_recognized",
      message: `مش فاهم الأمر. الأوامر المتاحة:\n${listing}`,
    };
    await audit(input, result);
    return result;
  }

  if (parsed.kind === "needs_parameters") {
    const result: CommandResult = {
      command: parsed.spec.id,
      ok: false,
      error: "missing_parameters",
      message: `الأمر ${parsed.spec.id} محتاج: ${parsed.missing.join(", ")}. مثال: ${parsed.spec.example}`,
    };
    await audit(input, result);
    return result;
  }

  const { spec } = parsed;

  if (ROLE_PRIORITY[input.role] < ROLE_PRIORITY[spec.minimumRole]) {
    const result: CommandResult = {
      command: spec.id,
      ok: false,
      error: "forbidden_role",
      message: `الأمر ${spec.id} متاح لدور ${spec.minimumRole} وأعلى فقط.`,
    };
    await audit(input, result);
    return result;
  }

  const validated = spec.schema.safeParse(parsed.params);
  if (!validated.success) {
    const result: CommandResult = {
      command: spec.id,
      ok: false,
      error: "invalid_parameters",
      message: `بيانات الأمر غير صحيحة: ${validated.error.issues
        .map((issue) => issue.path.join(".") || issue.message)
        .join(", ")}`,
    };
    await audit(input, result);
    return result;
  }

  if (spec.minimumPlatformRole) {
    const admin = await requirePlatformRole(
      spec.minimumPlatformRole,
      `agent.${spec.id}`
    );
    if (admin?.userId !== input.userId) {
      const result: CommandResult = {
        command: spec.id,
        ok: false,
        error: "forbidden_role",
        message: "هذا الأمر يتطلب صلاحية إدارة المنصة.",
      };
      await audit(input, result);
      return result;
    }
  }

  try {
    const result = await execute(spec, validated.data, input);
    if (
      !("pendingImage" in result) &&
      !("pendingIntegrationStatus" in result)
    ) {
      await audit(input, result);
    }
    return result;
  } catch (error) {
    const result: CommandResult = {
      command: spec.id,
      ok: false,
      error: "handler_failed",
      message: `الأمر اتنفّذ وفشل: ${
        error instanceof Error ? error.message : "unknown_error"
      }`,
    };
    await audit(input, result);
    return result;
  }
}

async function evolutionProjectId(organizationId: string): Promise<string> {
  return ensureEvolutionProject(organizationId);
}

async function execute(
  spec: CommandSpec,
  params: unknown,
  input: RunCommandInput
): Promise<PreparedCommand> {
  if (spec.id === "agents.stop" || spec.id === "agents.resume") {
    const stop = spec.id === "agents.stop";
    await recordEmergency(
      input.organizationId,
      stop ? EMERGENCY_STOP : EMERGENCY_RESUME,
      `${stop ? "Stopped" : "Resumed"} by owner command (user ${input.userId}).`
    );
    return {
      command: spec.id,
      ok: true,
      message: stop
        ? "تم إيقاف الطوارئ: مفيش وكيل ولا عامل دائم هيستلم مهمة جديدة في مساحة العمل دي لحد ما تستأنف."
        : "تم الاستئناف: الوكلاء والعمال الدائمون رجعوا يستلموا المهام.",
      data: { stopped: stop },
    };
  }

  if (spec.id === "agents.audit") {
    if (await isEmergencyStopped(input.organizationId)) {
      return {
        command: spec.id,
        ok: false,
        error: "emergency_stop",
        message: "إيقاف الطوارئ شغّال، فما اتجدولش أي شيء. استأنف الأول.",
      };
    }
    // Its own internal agent with exactly the platform-audit tools. The inspector is not
    // touched, and a disabled audit agent stays disabled.
    const auditor = await ensureAuditAgent(input.organizationId);
    if (!auditor.ok) {
      return {
        command: spec.id,
        ok: false,
        error: "audit_agent_unavailable",
        message:
          auditor.reason === "audit_agent_disabled"
            ? "وكيل فحص المنصة الشامل متعطّل في مساحة العمل، فما اتجدولش أي فحص. فعّله من مركز الوكلاء لو عايز تشغّله."
            : "وكيل فحص المنصة الشامل اتشالت منه أداة من أدوات الفحص، فما اتجدولش أي فحص. رجّعها له من مركز الوكلاء لو عايز تشغّله.",
        data: { reason: auditor.reason },
      };
    }
    const task = await createTask({
      ownerAgentId: auditor.agentId,
      organizationId: input.organizationId,
      // The owner's own command: the task belongs to them, so they see and run it.
      actorUserId: input.userId,
      title: "Full platform audit",
      instruction:
        "Run the platform-audit skill: workspace readiness, latest deployment, repository and connector status. Read-only.",
      createdBy: `owner-command:${input.userId}`.slice(0, 64),
      projectId: null,
      payload: {
        tool: "skill_run",
        skillId: "platform-audit",
        mode: "read_only",
        toolPayloads: {
          workspace_readiness_inspect: { label: "Full platform audit" },
        },
      },
    });
    return {
      command: spec.id,
      ok: true,
      queuedTask: { taskId: task.id, projectId: null },
      message: `اتجدول فحص المنصة الشامل على وكيل الفحص الشامل (مهمة ${task.id}). كل جزء هيظهر بنتيجته ودليله، وأي جزء يفشل هيظهر فاشل.`,
    };
  }

  if (spec.id === "agents.evolve" || spec.id === "agents.inspect") {
    if (await isEmergencyStopped(input.organizationId)) {
      return {
        command: spec.id,
        ok: false,
        error: "emergency_stop",
        message: "إيقاف الطوارئ شغّال، فما اتجدولش أي شيء. استأنف الأول.",
      };
    }
    const evolve = spec.id === "agents.evolve";
    // The platform check runs as the workspace's own internal inspector: created once,
    // read-only, assigned only the readiness tool. A disabled inspector stays disabled.
    const inspector = evolve
      ? null
      : await ensureInspectorAgent(input.organizationId);
    if (inspector && !inspector.ok) {
      return {
        command: spec.id,
        ok: false,
        error: "inspector_unavailable",
        message:
          inspector.reason === "inspector_disabled"
            ? "وكيل الفحص الداخلي متعطّل في مساحة العمل، فما اتجدولش أي فحص. فعّله من مركز الوكلاء لو عايز تشغّله."
            : "وكيل الفحص الداخلي اتشالت منه أداة الفحص، فما اتجدولش أي فحص. رجّعها له من مركز الوكلاء لو عايز تشغّله.",
        data: { reason: inspector.reason },
      };
    }
    const projectId = evolve
      ? await evolutionProjectId(input.organizationId)
      : null;
    const task = await createTask({
      ownerAgentId: inspector?.ok ? inspector.agentId : null,
      organizationId: input.organizationId,
      title: evolve
        ? evolutionTaskTitle(dubaiDate())
        : "Platform readiness inspection",
      instruction: evolve
        ? "Run the native daily evolution cycle (collect, score, specify) for this workspace."
        : "Inspect this workspace's agents, projects, tasks, schedules and executions.",
      createdBy: `owner-command:${input.userId}`.slice(0, 64),
      projectId,
      payload: evolve
        ? { tool: EVOLUTION_TOOL, projectId }
        : {
            tool: "workspace_readiness_inspect",
            label: "Owner platform check",
          },
    });
    return {
      command: spec.id,
      ok: true,
      queuedTask: { taskId: task.id, projectId },
      message: evolve
        ? `اتجدولت دورة التطوير لليوم ${dubaiDate()} على العامل الدائم (مهمة ${task.id}). المواصفة هتتحفظ في مشروع «ZOOKA Evolution».`
        : `اتجدول فحص المنصة على العامل الدائم (مهمة ${task.id}). التقرير هيظهر في المهمة بالأدلة.`,
    };
  }

  if (spec.id === "integrations.status") {
    // Google health may refresh credentials over HTTP. Finish this authorised
    // preparation transaction before status checks begin their own DB phases.
    return { pendingIntegrationStatus: true };
  }

  if (spec.id === "usage.status") {
    // The header and every quota check read entitlements (Stripe state plus
    // owner testing / launch grants). Read the same source here so the command
    // never contradicts the plan shown in the UI.
    const [entitlements, billing] = await Promise.all([
      getWorkspaceEntitlements(input.organizationId),
      getWorkspaceBilling(input.organizationId),
    ]);
    const plan = entitlements.plan.toLowerCase();
    return {
      command: spec.id,
      ok: true,
      message: `خطتك ${plan}. تشغيلات الوكيل: ${billing.usage.agentRuns}.`,
      data: {
        plan,
        grant: entitlements.grant,
        agentRuns: billing.usage.agentRuns,
        agentRunsRemaining: entitlements.agentRunsRemaining,
      },
    };
  }

  if (spec.id === "memory.history") {
    const rows = await getAgentHistory(
      input.organizationId,
      conversationKey(input.organizationId, input.userId),
      10
    );
    return {
      command: spec.id,
      ok: true,
      message: rows.length
        ? `آخر ${rows.length} رسالة محفوظة في السجل.`
        : "السجل فاضي لحد الآن.",
      data: rows,
    };
  }

  if (spec.id === "blog.create") {
    const article = params as z.infer<typeof blogParams>;
    await publishPost({
      slug: article.title,
      title: article.title,
      body: article.body,
      lang: article.lang ?? "ar",
      status: article.status ?? "draft",
      keyword: article.keyword ?? null,
    });
    return {
      command: spec.id,
      ok: true,
      message:
        article.status === "published"
          ? `المقال "${article.title}" اتنشر على المدونة.`
          : `المقال "${article.title}" اتحفظ كمسودة، جاهز للنشر.`,
      data: { title: article.title, status: article.status ?? "draft" },
    };
  }

  if (spec.id === "image.generate") {
    const image = params as z.infer<typeof imageParams>;
    if (!paidGenerationEnabled()) {
      return {
        command: spec.id,
        ok: false,
        error: "paid_disabled",
        message: PAID_IMAGE_DISABLED_MESSAGE,
      };
    }
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return {
        command: spec.id,
        ok: false,
        error: "image_storage_not_configured",
        message:
          "تخزين الصور غير مُعدّ على هذه البيئة. لم يُرسل طلب إلى مزوّد الصور.",
      };
    }

    try {
      // Returning from the preparation phase commits this shared allowance and
      // releases its workspace lock before inference or storage can begin.
      const job = await reserveGatewayImage({
        organizationId: input.organizationId,
        actionType: image.cartoon ? "CARTOON" : "IMAGE",
        prompt: image.prompt,
      });
      if (!job) {
        return {
          command: spec.id,
          ok: false,
          error: "daily_image_limit",
          message:
            "وصلت مساحة العمل إلى حد محاولات الصور اليومي (3). يتجدد الحد منتصف الليل بتوقيت UTC.",
        };
      }
      return {
        pendingImage: {
          jobId: job.id,
          prompt: image.prompt,
          cartoon: image.cartoon ?? false,
        },
      };
    } catch (error) {
      return imageFailure(input, error, "admission");
    }
  }

  return {
    command: spec.id,
    ok: false,
    error: "handler_failed",
    message: `الأمر ${spec.id} مش موصول بأي تنفيذ.`,
  };
}

async function completeIntegrationStatusCommand(
  input: RunCommandInput
): Promise<CommandResult> {
  try {
    const status = await getLiveIntegrationStatus(input.organizationId, {
      googleConfigured: isGoogleDriveConfigured(),
      runDb: integrationDbPhases({
        organizationId: input.organizationId,
        userId: input.userId,
      }),
    });
    const connected = [...status.connected];
    const needsReconnect = [...status.needsReconnect];
    return {
      command: "integrations.status",
      ok: true,
      message:
        connected.length === 0 && needsReconnect.length === 0
          ? "مفيش أي تكامل مربوط في مساحة العمل دي لحد الآن."
          : `مربوط وشغّال: ${connected.join(", ") || "لا شيء"}. محتاج إعادة ربط: ${
              needsReconnect.join(", ") || "لا شيء"
            }.`,
      data: { connected, needsReconnect },
    };
  } catch (error) {
    return {
      command: "integrations.status",
      ok: false,
      error: "handler_failed",
      message: `الأمر اتنفّذ وفشل: ${
        error instanceof Error ? error.message : "unknown_error"
      }`,
    };
  }
}

async function completeImageCommand(
  input: RunCommandInput,
  image: PendingImageCommand["pendingImage"]
): Promise<CommandResult> {
  let stage: "generation" | "persistence" = "generation";
  try {
    const url = await generateStoredImage({
      organizationId: input.organizationId,
      jobId: image.jobId,
      prompt: image.prompt,
      cartoon: image.cartoon,
    });
    stage = "persistence";
    const saved = await commandPhase(input, () =>
      finishMediaJob({
        id: image.jobId,
        status: "succeeded",
        assetUrl: url,
      })
    );
    if (!saved) {
      throw new Error("Unable to commit image result");
    }
    return {
      command: "image.generate",
      ok: true,
      message: "الصورة اتولّدت واتحفظت في تخزين مساحة العمل.",
      data: { jobId: image.jobId, url },
    };
  } catch (error) {
    return imageFailure(input, error, stage, image.jobId);
  }
}

async function imageFailure(
  input: RunCommandInput,
  error: unknown,
  stage: "admission" | "generation" | "persistence",
  jobId?: string
): Promise<CommandResult> {
  const reference = randomUUID();
  const disabled = error instanceof ImageGenerationDisabledError;
  const failedStage = error instanceof ImageStageError ? error.stage : stage;
  if (!disabled) {
    console.error("[agent-image] operation failed", {
      reference,
      stage: failedStage,
      category: error instanceof ImageStageError ? error.category : "unknown",
      upstreamStatus:
        error instanceof ImageStageError ? error.upstreamStatus : null,
    });
  }
  if (jobId) {
    await commandPhase(input, () =>
      finishMediaJob({
        id: jobId,
        status: "failed",
        error: disabled
          ? "paid_disabled"
          : `Image ${failedStage} failed. Reference: ${reference}`,
      })
    ).catch(() => {
      console.error("[agent-image] failure status could not be persisted", {
        reference,
      });
    });
  }
  return {
    command: "image.generate",
    ok: false,
    error: disabled ? "paid_disabled" : "handler_failed",
    message: disabled
      ? PAID_IMAGE_DISABLED_MESSAGE
      : `تعذّر إكمال الصورة. مرجع الدعم: ${reference}`,
    data: jobId ? { jobId } : undefined,
  };
}

/** Public catalogue for the console UI: no secrets, no handler internals. */
export function commandCatalogue() {
  return COMMANDS.map((command) => ({
    id: command.id,
    titleAr: command.titleAr,
    descriptionAr: command.descriptionAr,
    minimumRole: command.minimumRole,
    minimumPlatformRole: command.minimumPlatformRole,
    example: command.example,
    requiresConfiguration: command.requiresConfiguration,
  }));
}
