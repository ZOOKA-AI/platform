"use client";

import { type RunReport, STATUS_LABELS } from "@/lib/ai/execution-status";
import { isPlatformToolName, platformToolLabels } from "@/lib/ai/platform-cards";
import { unprovenCount } from "@/lib/proof/evidence";
import { ExecutionStatusBadge } from "./tool-execution-card";

/**
 * The server's account of one reply: which model really answered, whether agent mode was
 * really active, and every tool call with its recorded outcome. Shown under the reply so a
 * claim in the text can be checked against what ran.
 */
export function RunReportPanel({
  report,
  lang = "ar",
  onRetryDraft,
}: {
  report: RunReport;
  lang?: "ar" | "en";
  onRetryDraft?: (draft: string) => void;
}) {
  const failedTools = report.executions.filter(
    (entry) => entry.status === "FAILED"
  );
  const unproven = unprovenCount(report.executions);
  const lastFailure = failedTools.at(-1);
  const usageEstimate =
    report.routing?.usageEstimateUsd === undefined
      ? report.routing?.actualCostUsd
      : report.routing.usageEstimateUsd;
  const level =
    report.agentMode.level ??
    (report.agentMode.active
      ? "full"
      : report.agentMode.requested
        ? "limited"
        : "off");
  return (
    <>
      {report.honesty && (
        <p
          className="w-full rounded-lg border border-amber-500/50 bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200"
          data-testid="execution-honesty-warning"
          role="status"
        >
          ⚠ {report.honesty.note.ar}
          <span className="block opacity-80" dir="ltr">
            {report.honesty.note.en}
          </span>
        </p>
      )}
      <details
        className="bg-muted/30 w-full rounded-lg border p-3 text-xs"
        data-testid="run-report"
      >
        <summary className="cursor-pointer select-none">
          <span className="font-medium">سجل التنفيذ</span>
          <span className="text-muted-foreground ms-2" dir="ltr">
            {report.model.served}
          </span>
          <span className="text-muted-foreground ms-2">
            · أدوات نُفذت: {report.executions.length}
          </span>
          {unproven > 0 && (
            <span
              className="ms-2 text-amber-700 dark:text-amber-300"
              data-testid="proof-missing"
            >
              بلا دليل: {unproven}
            </span>
          )}
          {failedTools.length > 0 && (
            <span className="ms-2 text-red-700 dark:text-red-300">
              فشل: {failedTools.length}
            </span>
          )}
          {level === "limited" && (
            <span
              className="ms-2 rounded-full border border-orange-500/40 px-2 text-orange-700 dark:text-orange-300"
              data-testid="agent-mode-limited"
            >
              وضع الوكيل محدود
            </span>
          )}
        </summary>
        <div className="mt-2 space-y-2">
          <p>
            النموذج المطلوب: <span dir="ltr">{report.model.requested}</span> —
            الذي أجاب فعلًا:{" "}
            <span data-testid="served-model" dir="ltr">
              {report.model.providerModelId ?? report.model.served}
            </span>
          </p>
          {report.model.fallback && (
            <p
              className="text-orange-700 dark:text-orange-300"
              data-testid="model-fallback"
            >
              تم التحويل إلى نموذج بديل:{" "}
              <span dir="ltr">{report.model.fallback.to}</span>
            </p>
          )}
          <p>
            وضع الوكيل:{" "}
            {level === "full"
              ? "مفعل بأدوات تنفيذ"
              : level === "limited"
                ? "محدود (لا توجد أدوات تنفيذ متاحة لهذا الطلب)"
                : "غير مفعل"}{" "}
            — الأدوات المتاحة: {report.toolsAvailable.length}
          </p>
          {report.routing && (
            <p data-testid="routing-info">
              التوجيه:{" "}
              <span dir="ltr">{report.routing.mode.toUpperCase()}</span> —
              المهمة:{" "}
              <span dir="ltr">
                {report.routing.taskType}/{report.routing.complexity}
              </span>{" "}
              — السبب: <span dir="ltr">{report.routing.reason}</span>
              {" — "}التكلفة التقديرية:{" "}
              <span dir="ltr">
                {report.routing.estimatedCostUsd === null
                  ? "—"
                  : `$${report.routing.estimatedCostUsd.toFixed(5)}`}
              </span>
              {" — "}تقدير حسب التوكنات المسجّلة:{" "}
              <span data-testid="actual-cost" dir="ltr">
                {usageEstimate == null ? "—" : `$${usageEstimate.toFixed(5)}`}
                {report.routing.inputTokens === null
                  ? ""
                  : ` (${report.routing.inputTokens}+${report.routing.outputTokens} tokens)`}
              </span>
              {report.routing.switches.map((change) => (
                <span
                  className="block text-orange-700 dark:text-orange-300"
                  dir="ltr"
                  key={`${change.from}-${change.to}`}
                >
                  switch: {change.from} → {change.to} ({change.reason})
                </span>
              ))}
            </p>
          )}
          {onRetryDraft && lastFailure && (
            <button
              className="hover:bg-muted rounded-md border px-3 py-1.5"
              onClick={() =>
                onRetryDraft(
                  `راجع الخطوة التي فشلت (الأداة ${lastFailure.tool}، المعرّف ${lastFailure.toolCallId}). اقترح طريقة لإعادة المحاولة واعرضها للمراجعة قبل التنفيذ.`
                )
              }
              type="button"
            >
              تجهيز طلب إعادة المحاولة
            </button>
          )}
          {report.modelError && (
            <p className="text-red-700 dark:text-red-300">
              {report.modelError}
            </p>
          )}
          {report.executions.length === 0 ? (
            <p className="text-muted-foreground" data-testid="no-tool-executed">
              لم تُنفذ أي أداة في هذا الرد — أي PASS في النص غير مثبت.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start" dir="ltr">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="pe-2 text-start">Tool</th>
                    <th className="pe-2 text-start">Status</th>
                    <th className="pe-2 text-start">Proof</th>
                    <th className="pe-2 text-start">HTTP</th>
                    <th className="pe-2 text-start">ms</th>
                    <th className="text-start">Tool Call ID</th>
                  </tr>
                </thead>
                <tbody>
                  {report.executions.map((entry) => (
                    <tr
                      key={entry.executionId ?? entry.toolCallId}
                      title={entry.error ?? STATUS_LABELS[entry.status].en}
                    >
                      <td className="pe-2 font-mono">{entry.tool}</td>
                      <td className="pe-2">
                        <ExecutionStatusBadge status={entry.status} />
                      </td>
                      <td
                        className="pe-2"
                        data-testid="proof-cell"
                        title={
                          [
                            entry.proof?.ref,
                            entry.proof?.facts?.size
                              ? `${entry.proof.facts.size} bytes`
                              : null,
                            entry.proof?.facts?.etag,
                          ]
                            .filter(Boolean)
                            .join(" · ") || undefined
                        }
                      >
                        {entry.proof?.status === "UNPROVEN"
                          ? "✗ none"
                          : entry.proof?.verification === "VERIFIED"
                            ? `✓ ${entry.proof.kind} verified`
                            : entry.proof?.verification === "REJECTED"
                              ? `✗ ${entry.proof.reason ?? "rejected"}`
                              : entry.proof?.status === "PROVEN"
                                ? `◔ ${entry.proof.kind} claimed`
                                : "—"}
                      </td>
                      <td className="pe-2">{entry.httpStatus ?? "—"}</td>
                      <td className="pe-2">{entry.durationMs}</td>
                      <td className="font-mono">
                        {entry.toolCallId.slice(0, 18)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </details>
    </>
  );
}
