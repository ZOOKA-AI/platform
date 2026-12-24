import { and, desc, eq, like } from "drizzle-orm";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { adminDb } from "@/lib/db/queries";
import {
  webhookEvent as hooks,
  platformAuditLog as log,
} from "@/lib/db/schema";
import { delivery } from "@/lib/settings/events";

export async function History({
  ar,
  events,
}: {
  ar: boolean;
  events: boolean;
}) {
  const ctx = await getWorkspaceContext();
  if (!ctx || ctx.user.type === "guest") {
    return null;
  }
  if (events && ctx.role === "member") {
    return null;
  }
  try {
    const rows = events
      ? (
          await adminDb()
            .select({ id: hooks.id, at: hooks.receivedAt, body: hooks.payload })
            .from(hooks)
            .where(
              and(
                eq(hooks.provider, "workspace-event"),
                like(hooks.externalId, `${ctx.organizationId}:%`)
              )
            )
            .orderBy(desc(hooks.receivedAt))
            .limit(5)
        ).map((row) => ({
          id: row.id,
          at: row.at,
          label:
            delivery.shape.event.safeParse(
              (row.body as { event?: string } | null)?.event
            ).data ?? "—",
        }))
      : await adminDb()
          .select({ id: log.id, at: log.createdAt, label: log.target })
          .from(log)
          .where(
            and(
              eq(log.actorUserId, ctx.user.id),
              eq(log.action, "account.sign_in"),
              eq(log.outcome, "allowed")
            )
          )
          .orderBy(desc(log.createdAt))
          .limit(5);
    return (
      <details className="text-sm">
        <summary className="cursor-pointer py-2">
          {events
            ? ar
              ? "آخر الأحداث الواردة"
              : "Recent incoming events"
            : ar
              ? "آخر عمليات تسجيل الدخول"
              : "Recent sign-ins"}
        </summary>
        {!rows.length && <p>{ar ? "لا توجد سجلات بعد" : "No records yet"}</p>}
        <ul>
          {rows.map(({ id, at, label }) => (
            <li dir="ltr" key={id}>
              {label} ·{" "}
              {new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC
            </li>
          ))}
        </ul>
      </details>
    );
  } catch {
    return <p>{ar ? "تعذّر تحميل السجل" : "History unavailable"}</p>;
  }
}
