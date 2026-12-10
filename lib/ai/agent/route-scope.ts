import { z } from "zod";

export const routeScopeSchema = z.enum(["/", "/orphansservice"]);
export type RouteScope = z.infer<typeof routeScopeSchema>;

export const scopeProfiles = {
  "/": { maxSteps: 5, maxToolCalls: 5, protectedSources: false },
  "/orphansservice": { maxSteps: 5, maxToolCalls: 5, protectedSources: true },
} as const satisfies Record<
  RouteScope,
  { maxSteps: number; maxToolCalls: number; protectedSources: boolean }
>;

/** Each authenticated request creates its own counter. Claim before awaiting
 * work so parallel SDK calls share the same five slots as sequential calls. */
export function createRouteToolBudget(scope: RouteScope) {
  const { maxToolCalls } = scopeProfiles[scope];
  let calls = 0;
  return {
    get exhausted() {
      return calls >= maxToolCalls;
    },
    take() {
      if (calls >= maxToolCalls) return false;
      calls++;
      return true;
    },
  };
}
