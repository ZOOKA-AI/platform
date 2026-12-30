"use client";

import type { UseChatHelpers } from "@ai-sdk/react";
import { useBilling } from "@/components/billing-provider";
import {
  GoogleWorkspaceConsentNotice,
  isGoogleWorkspaceHandoff,
} from "@/components/google-workspace-consent-notice";
import { providerForTool } from "@/lib/agent/connector-status";
import { savePendingTask } from "@/lib/agent/pending-task";
import {
  classifyToolPart,
  type ExecutionLogEntry,
  type ExecutionStatus,
  STATUS_LABELS,
} from "@/lib/ai/execution-status";
import { safeCallbackPath } from "@/lib/auth/safe-callback";
import { browserAction } from "@/lib/browser/task-view";
import {
  connectorSettingsHref,
  safeReturnPath,
} from "@/lib/integrations/settings-link";
import type { ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";

const TONE: Record<ExecutionStatus, string> = {
  AVAILABLE: "border-border text-muted-foreground",
  CONNECTED: "border-border text-muted-foreground",
  EXECUTING: "border-blue-500/40 text-blue-700 dark:text-blue-300",
  SUCCESS: "border-green-600/40 text-green-700 dark:text-green-300",
  FAILED: "border-red-600/40 text-red-700 dark:text-red-300",
  BLOCKED: "border-orange-500/40 text-orange-700 dark:text-orange-300",
  NEEDS_APPROVAL: "border-yellow-500/50 text-yellow-800 dark:text-yellow-300",
  NOT_TESTED: "border-border text-muted-foreground",
};

export function ExecutionStatusBadge({ status }: { status: ExecutionStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium",
        TONE[status]
      )}
      data-status={status}
      data-testid="tool-status"
    >
      {STATUS_LABELS[status].ar}
    </span>
  );
}

interface GenericToolPart {
  type: string;
  toolCallId: string;
  state?: string;
  output?: unknown;
  errorText?: string;
  input?: unknown;
  approval?: { id: string; approved?: boolean };
}

/**
 * What a code run will do, shown before the user approves it: the exact program, its input files,
 * the network it may reach and its time limit. Approving a billed run blind is not consent.
 */
function RunCodeApprovalDetails({ input }: { input: unknown }) {
  const value = (input ?? {}) as {
    language?: string;
    code?: string;
    files?: Array<{ name?: string; content?: string }>;
    allowedDomains?: string[];
    timeoutSeconds?: number;
  };
  return (
    <div
      className="mt-3 space-y-2 text-xs"
      data-testid="run-code-approval"
      dir="ltr"
    >
      <p className="text-muted-foreground">
        {value.language ?? "?"} · {value.timeoutSeconds ?? 60}s ·{" "}
        {value.allowedDomains?.length
          ? `network: ${value.allowedDomains.join(", ")}`
          : "no network"}
      </p>
      {value.files?.length ? (
        <p className="text-muted-foreground">
          files:{" "}
          {value.files
            .map((f) => `${f.name ?? "?"} (${(f.content ?? "").length} chars)`)
            .join(", ")}
        </p>
      ) : null}
      <pre className="bg-muted max-h-64 overflow-auto rounded-md p-2 font-mono text-[11px] whitespace-pre-wrap">
        {value.code ?? ""}
      </pre>
    </div>
  );
}

/**
 * Before leaving for a consent screen from a tool card, keep the chat's current request so it is
 * resumed on return (see lib/agent/pending-task.ts). The product is not the shared callback ID.
 */
function keepRequestForReturn(
  returnTo: string | null,
  provider: string | null
) {
  const chatId = returnTo?.startsWith("/chat/") ? returnTo.slice(6) : null;
  if (chatId && provider) {
    savePendingTask(chatId, provider);
  }
}

/**
 * A file the tool actually produced, as a link this site serves.
 *
 * The chat used to depend on the model quoting the link correctly, and production
 * 2026-12-03 showed it inventing `platform.zoka.ai`. The button comes from the tool output,
 * so the download works whether or not the prose mentions it.
 */
function downloadOf(output: unknown): { url: string; filename: string } | null {
  if (!output || typeof output !== "object") {
    return null;
  }
  const value = output as { url?: unknown; filename?: unknown; path?: unknown };
  const raw =
    typeof value.url === "string"
      ? value.url
      : typeof value.path === "string"
        ? value.path
        : null;
  if (!raw) {
    return null;
  }
  // Same origin only: an absolute link from a tool result may keep its path, never another host.
  let url = raw;
  try {
    const parsed = new URL(raw, window.location.origin);
    if (parsed.origin !== window.location.origin) {
      return null;
    }
    url = `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
  if (!url.startsWith("/api/files/")) {
    return null;
  }
  const filename =
    typeof value.filename === "string" && value.filename.trim()
      ? value.filename.trim()
      : (url.split("/").pop() ?? "file");
  return { url, filename };
}

function reauthorizeUrlOf(output: unknown): string | null {
  if (!output || typeof output !== "object") {
    return null;
  }
  const value = (output as { reauthorizeUrl?: unknown }).reauthorizeUrl;
  // Only same-origin paths; a tool result must never send the user to another site.
  return typeof value === "string" ? safeCallbackPath(value) : null;
}

const GOOGLE_PRODUCTS = new Set(["gmail", "google_drive", "google_calendar"]);

function reconnectFor(part: GenericToolPart, chatId: string) {
  const raw = reauthorizeUrlOf(part.output);
  if (!raw) {
    return null;
  }
  const name = part.type.slice("tool-".length);
  const provider =
    providerForTool(name) ??
    providerForTool("", part.input) ??
    providerForTool("", part.output);
  const returnTo =
    safeReturnPath(`/chat/${chatId}`) ??
    safeReturnPath(
      new URL(raw, "https://local.invalid").searchParams.get("returnTo")
    );
  const google =
    GOOGLE_PRODUCTS.has(provider ?? "") || isGoogleWorkspaceHandoff(raw);
  if (!google) {
    return { href: raw, provider, returnTo, google: false };
  }

  // A read failure must not start the shared full Google grant. Settings offers the same personal
  // disclosure and explicit read/full choices as Smart Connect, preserving the actual product.
  const requestedProvider = GOOGLE_PRODUCTS.has(provider ?? "")
    ? provider
    : null;
  const href = requestedProvider
    ? connectorSettingsHref(requestedProvider, returnTo)
    : `/settings/integrations${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}#connector-settings`;
  return { href, provider: requestedProvider, returnTo, google: true };
}

/**
 * Card for every tool without a dedicated renderer. Before this, such tools rendered nothing,
 * so a GitHub read that failed with 401 left only the model's prose (which said PASS).
 * The status comes from the output and the server execution ledger, never from the model.
 */
export function ToolExecutionCard({
  chatId,
  part,
  ledger,
  addToolApprovalResponse,
  isReadonly,
}: {
  chatId: string;
  part: GenericToolPart;
  ledger?: ExecutionLogEntry[];
  addToolApprovalResponse: UseChatHelpers<ChatMessage>["addToolApprovalResponse"];
  isReadonly: boolean;
}) {
  const name = part.type.slice("tool-".length);
  const { status, error } = classifyToolPart(part, ledger);
  const entry = ledger?.find((line) => line.toolCallId === part.toolCallId);
  const { lang } = useBilling();
  const reconnect = reconnectFor(part, chatId);
  const googleWrite =
    name === "sendGmailMessage" || name === "createCalendarEvent";
  // Computer files have a separate, owner-only delivery path below.
  const download =
    status === "SUCCESS" && name !== "runCode" ? downloadOf(part.output) : null;
  const approvalId = part.approval?.id;
  const action = browserAction(part.type, lang);
  const ar = lang === "ar";
  const command = part.input as
    | { selector?: unknown; text?: unknown }
    | undefined;
  const machine =
    !isReadonly &&
    name === "runCode" &&
    part.state === "output-available" &&
    part.output &&
    typeof part.output === "object"
      ? (part.output as {
          files?: unknown;
          durationMs?: unknown;
          creditsCharged?: unknown;
          billingStatus?: unknown;
          billingReference?: unknown;
          creditReservation?: { reference?: unknown };
          success?: unknown;
          exitCode?: unknown;
          executionId?: unknown;
        })
      : null;
  const settled =
    machine?.billingStatus === "settled" ||
    machine?.billingStatus === "already_settled";
  const charged =
    (settled || machine?.billingStatus === "internal_budget") &&
    typeof machine.creditsCharged === "number" &&
    Number.isFinite(machine.creditsCharged) &&
    machine.creditsCharged >= 0
      ? machine.creditsCharged
      : null;
  const unconfirmed =
    machine?.billingStatus === "unconfirmed" || (settled && charged === null);
  // Settled runs omit the reservation object. The meter keys customer holds by tool call.
  const reference =
    machine?.billingReference ??
    machine?.creditReservation?.reference ??
    (settled ? `computer:${part.toolCallId}` : null);
  const canDownload =
    status === "SUCCESS" &&
    machine?.success === true &&
    machine.exitCode === 0 &&
    entry?.tool === "runCode" &&
    entry.approved === true &&
    part.approval?.approved !== false &&
    (machine.executionId === undefined ||
      machine.executionId === entry.executionId);
  if (action && (status === "SUCCESS" || status === "EXECUTING")) {
    return (
      <div
        className="text-muted-foreground flex min-w-0 items-center gap-2 py-1 text-xs"
        data-testid="tool-execution-card"
        data-tool={name}
        dir={ar ? "rtl" : "ltr"}
      >
        <span
          aria-hidden
          className={
            status === "SUCCESS"
              ? "size-2 rounded-full bg-emerald-500"
              : "size-2 animate-pulse rounded-full bg-blue-500"
          }
        />
        <span>{action}</span>
        <span
          className="ms-auto"
          data-status={status}
          data-testid="tool-status"
        >
          {STATUS_LABELS[status][lang]}
        </span>
      </div>
    );
  }

  return (
    <div
      className="bg-card w-[min(100%,480px)] rounded-lg border p-3 text-sm"
      data-testid="tool-execution-card"
      data-tool={name}
    >
      <div className="flex items-center justify-between gap-2">
        <code className="truncate font-mono text-xs" dir="ltr">
          {action ?? name}
        </code>
        <ExecutionStatusBadge status={status} />
      </div>
      {error && status !== "SUCCESS" && (
        <p
          className="text-muted-foreground mt-2 text-xs break-words"
          dir="auto"
        >
          {error}
        </p>
      )}
      {entry && (
        <p
          className="text-muted-foreground mt-2 font-mono text-[11px]"
          dir="ltr"
        >
          <span title={`toolCallId ${entry.toolCallId}`}>
            {(entry.executionId ?? entry.toolCallId).slice(0, 28)}
          </span>{" "}
          · {entry.durationMs}ms
          {entry.attempts && entry.attempts > 1 ? " · أُعيدت المحاولة" : ""}
          {entry.httpStatus ? ` · HTTP ${entry.httpStatus}` : ""}
          {entry.connectorState ? ` · ${entry.connectorState}` : ""}
        </p>
      )}
      {!isReadonly &&
        status === "NEEDS_APPROVAL" &&
        (name === "browserClick" || name === "browserType") && (
          <div className="bg-muted my-2 space-y-1 rounded-md p-2 text-xs break-all">
            <p>
              {ar ? "الهدف في الصفحة الحالية" : "Target on the current page"}
            </p>
            <code dir="ltr">
              {typeof command?.selector === "string" ? command.selector : "—"}
            </code>
            {name === "browserType" && typeof command?.text === "string" && (
              <p dir="auto">{command.text}</p>
            )}
          </div>
        )}
      {machine && (
        <div className="mt-2 space-y-2 text-xs" dir={ar ? "rtl" : "ltr"}>
          <p>
            {ar ? "كمبيوتر زوكا المعزول" : "ZOOKA isolated computer"}
            {typeof machine.durationMs === "number" &&
              ` · ${machine.durationMs} ms`}
            {charged !== null && ` · ${charged} ${ar ? "رصيد" : "credits"}`}
          </p>
          {unconfirmed && (
            <p>{ar ? "التسوية غير مؤكدة" : "Settlement unconfirmed"}</p>
          )}
          {typeof reference === "string" &&
            /^[A-Za-z0-9:_-]{1,128}$/.test(reference) && (
              <p className="break-all">
                {ar ? "مرجع الفوترة" : "Billing reference"}{" "}
                <code dir="ltr">{reference}</code>
              </p>
            )}
          {canDownload &&
            Array.isArray(machine.files) &&
            machine.files.slice(0, 10).map((file) => {
              if (
                !file ||
                typeof file !== "object" ||
                typeof file.path !== "string" ||
                typeof file.name !== "string"
              ) {
                return null;
              }
              const artifact = downloadOf({
                path: file.path,
                filename: file.name,
              });
              return artifact ? (
                <a
                  className="block break-all underline"
                  download={artifact.filename}
                  href={artifact.url}
                  key={artifact.url}
                >
                  {ar ? "تنزيل" : "Download"} {artifact.filename}
                </a>
              ) : null;
            })}
        </div>
      )}
      {!isReadonly && status === "NEEDS_APPROVAL" && name === "runCode" && (
        <RunCodeApprovalDetails input={part.input} />
      )}
      {!isReadonly && status === "NEEDS_APPROVAL" && approvalId && (
        <div className="mt-3 flex justify-end gap-2">
          <button
            className="hover:bg-muted rounded-md border px-3 py-1.5 text-sm"
            data-testid="tool-deny"
            onClick={() =>
              addToolApprovalResponse({
                id: approvalId,
                approved: false,
                reason: "User denied",
              })
            }
            type="button"
          >
            رفض
          </button>
          <button
            className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-3 py-1.5 text-sm"
            data-testid="tool-approve"
            onClick={() =>
              addToolApprovalResponse({ id: approvalId, approved: true })
            }
            type="button"
          >
            موافقة
          </button>
        </div>
      )}
      {download && (
        <a
          className="bg-primary text-primary-foreground hover:bg-primary/90 mt-3 inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm"
          data-testid="tool-download"
          download={download.filename}
          href={download.url}
          rel="noopener"
        >
          تنزيل {download.filename}
        </a>
      )}
      {reconnect?.google && (status === "FAILED" || status === "BLOCKED") && (
        <>
          <GoogleWorkspaceConsentNotice
            access={
              reconnect.provider === "google_calendar"
                ? "full"
                : reconnect.provider === "google_drive"
                  ? "read"
                  : "choice"
            }
            ar={lang === "ar"}
            provider={reconnect.provider}
          />
          {googleWrite && (
            <p className="text-muted-foreground mt-2 text-xs">
              {lang === "ar"
                ? "يتطلب هذا الإجراء صلاحية الكتابة للمنتج الموضّح في الإعدادات. اخترها صراحةً إذا أردت متابعة هذا الإجراء."
                : "This action needs the product’s write permission shown in settings. Choose them explicitly if you want to continue this action."}
            </p>
          )}
        </>
      )}
      {reconnect && (status === "FAILED" || status === "BLOCKED") && (
        <a
          className="hover:bg-muted mt-3 inline-block rounded-md border px-3 py-1.5 text-sm"
          data-testid="tool-reconnect"
          href={reconnect.href}
          onClick={(event) => {
            if (!event.defaultPrevented) {
              keepRequestForReturn(reconnect.returnTo, reconnect.provider);
            }
          }}
        >
          {reconnect.google
            ? lang === "ar"
              ? "مراجعة صلاحيات Google"
              : "Review Google permissions"
            : lang === "ar"
              ? "ربط / إعادة التفويض"
              : "Connect / reauthorize"}
        </a>
      )}
    </div>
  );
}
