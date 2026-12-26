"use client";

import { ArrowRight, ExternalLink, Workflow } from "lucide-react";
import { useState } from "react";
import type {
  N8nExecutionSummary,
  N8nWorkflowSummary,
} from "@/lib/integrations/n8n/admin-overview";

export function WorkflowInspector({
  workflows,
  executions,
  available,
  ar,
}: {
  workflows: N8nWorkflowSummary[];
  executions: N8nExecutionSummary[];
  available: boolean;
  ar: boolean;
}) {
  const [id, setId] = useState(workflows[0]?.id);
  const [node, setNode] = useState<number | null>(null);
  const flow = workflows.find((item) => item.id === id) ?? workflows[0];
  if (!flow) {
    return (
      <p role="status">
        {ar
          ? "لا توجد مسارات متاحة لهذه المساحة."
          : "No workflows available in this workspace."}
      </p>
    );
  }
  const runs = executions.filter((item) => item.workflowId === flow.id);
  const graph = flow.graph;
  const selected = node === null ? null : graph?.nodes[node];
  return (
    <main className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label={ar ? "مسار العمل" : "Workflow"}
          className="max-w-full rounded-xl border p-3 text-sm"
          onChange={(e) => {
            setId(e.target.value);
            setNode(null);
          }}
          value={flow.id}
        >
          {workflows.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
        <span className="text-sm">
          {flow.active
            ? ar
              ? "مفعّل"
              : "Active"
            : ar
              ? "غير مفعّل"
              : "Inactive"}
        </span>
        <a
          className="flex items-center gap-2 rounded-lg border p-3 text-sm"
          href={flow.deepLink}
          rel="noopener noreferrer"
          target="_blank"
        >
          {ar ? "فتح محرر n8n" : "Open n8n editor"}
          <ExternalLink size={16} />
        </a>
      </div>
      <section className="rounded-2xl border border-blue-950 bg-[#09172b] bg-[radial-gradient(#283c56_1px,transparent_1px)] bg-size-[18px_18px] p-4 text-sky-50">
        <h2 className="mb-4 font-medium">
          {ar
            ? "العقد والاتصالات للقراءة فقط"
            : "Read-only nodes and connections"}
        </h2>
        {graph ? (
          <>
            {graph.truncated && (
              <p role="status">
                {ar
                  ? "المخطط جزئي. افتح المحرر لعرضه بالكامل."
                  : "Partial graph. Open the editor to inspect all connections."}
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" dir="ltr">
              {graph.nodes.map((n) => (
                <button
                  aria-pressed={n.index === node}
                  className="flex flex-wrap items-center gap-2 rounded-2xl border border-blue-300/30 bg-slate-900 p-4 text-start text-sm break-all hover:border-cyan-200 aria-pressed:border-cyan-200 aria-pressed:bg-sky-950"
                  key={n.index}
                  onClick={() => setNode(n.index === node ? null : n.index)}
                  type="button"
                >
                  <Workflow className="shrink-0 text-cyan-300" size={18} />
                  <span>
                    #{n.index + 1} {n.kind}
                  </span>
                  {n.disabled && <span>{ar ? "معطّل" : "Disabled"}</span>}
                  {n.next.length > 0 && (
                    <span className="flex w-full items-center gap-2 text-xs text-cyan-200">
                      <ArrowRight size={14} />
                      {n.next.map((to) => `#${to + 1}`).join(", ")}
                    </span>
                  )}
                </button>
              ))}
            </div>
            {selected && (
              <div
                aria-live="polite"
                className="mt-4 rounded-xl border border-cyan-200/30 bg-slate-900 p-3 text-sm"
              >
                <h3>
                  {ar ? "العقد التالية" : "Following nodes"} · {selected.kind}
                </h3>
                {selected.next.length === 0
                  ? ar
                    ? "لا توجد وصلات ظاهرة"
                    : "No visible outgoing edges"
                  : selected.next.map((to) => (
                      <button
                        className="m-1 rounded-lg bg-sky-950 p-3"
                        key={to}
                        onClick={() => setNode(to)}
                        type="button"
                      >
                        #{to + 1} {graph.nodes[to].kind}
                      </button>
                    ))}
              </div>
            )}
          </>
        ) : (
          <p>
            {ar
              ? "تفاصيل العقد غير متاحة من الخادم."
              : "No node details returned by the server."}
          </p>
        )}
      </section>
      <h2>{ar ? "آخر التشغيلات المبلّغ عنها" : "Recent reported executions"}</h2>
      {available ? (
        runs.length ? (
          <ul>
            {runs.map((run) => (
              <li
                className="flex flex-wrap justify-between gap-2 border-b p-3 text-sm"
                key={run.id}
              >
                <bdi>#{run.id}</bdi>
                <bdi>{run.status}</bdi>
                <bdi>{run.startedAt ?? "—"}</bdi>
              </li>
            ))}
          </ul>
        ) : (
          <p>
            {ar
              ? "لا توجد تشغيلات في السجل المسترجع."
              : "No runs in the returned history."}
          </p>
        )
      ) : (
        <p role="alert">
          {ar ? "سجل التشغيل غير متاح" : "Execution log unavailable"}
        </p>
      )}
    </main>
  );
}
