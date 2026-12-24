import { z } from "zod";

export const routeScopeSchema = z.enum(["/", "/orphansservice"]);
export type RouteScope = z.infer<typeof routeScopeSchema>;
export const scopeProfiles = {
  "/": { maxSteps: 16, maxToolCalls: 5, protectedSources: false },
  "/orphansservice": { maxSteps: 5, maxToolCalls: 5, protectedSources: true },
} as const;

export function createRouteToolBudget(scope: RouteScope) {
  const { maxToolCalls } = scopeProfiles[scope];
  let calls = 0;
  return {
    get exhausted() {
      return calls >= maxToolCalls;
    },
    take() {
      if (calls >= maxToolCalls) {
        return false;
      }
      calls++;
      return true;
    },
  };
}

export const bindingSchema = z
  .object({
    routeScope: routeScopeSchema,
    organizationId: z.string().uuid(),
    userId: z.string().uuid(),
    sessionId: z.string().uuid(),
  })
  .strict();
export type AgentBinding = z.infer<typeof bindingSchema>;

// Both bindings must be resolved from authenticated server state and stored session.
// A browser route is a presentation hint, not authority to change the scope.
export function assertBinding(
  expected: AgentBinding,
  actual: unknown
): AgentBinding {
  const a = bindingSchema.parse(actual);
  const e = bindingSchema.parse(expected);
  if (
    a.routeScope !== e.routeScope ||
    a.organizationId !== e.organizationId ||
    a.userId !== e.userId ||
    a.sessionId !== e.sessionId
  ) {
    throw new Error("scope_mismatch");
  }
  return e;
}
export interface HistoryEntry {
  role: "user" | "assistant" | "tool";
  kind: "administrative" | "protected-source" | "tool-state";
  text?: string;
}
export function compactScopedHistory(history: readonly HistoryEntry[]) {
  const safe = history.filter(
    (h): h is HistoryEntry & { text: string } =>
      h.kind === "administrative" &&
      (h.role === "user" || h.role === "assistant") &&
      typeof h.text === "string" &&
      h.text.length <= 1600
  );
  const recent = safe.slice(-12);
  // Bounded deterministic administrative context; publisher text excluded, not summarized.
  return {
    recent: recent.map((h) => ({ role: h.role, content: h.text })),
    summary:
      "Earlier administrative messages retained: " +
      (safe.length - recent.length) +
      ". Re-read account state from authorized tools.",
  };
}
