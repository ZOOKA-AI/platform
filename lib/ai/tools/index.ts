import { createPlatformTools as existing } from "./platform";
import {
  createScopedServiceTools,
  type ScopedContext,
} from "./scoped-services";

type Principal = Parameters<typeof existing>[0];
export function createPlatformTools(
  p:
    | {
        routeScope: "/";
        principal: Principal;
      }
    | Principal
): ReturnType<typeof existing>;
export function createPlatformTools(p: {
  routeScope: "/orphansservice";
  service: ScopedContext;
}): ReturnType<typeof createScopedServiceTools>;
export function createPlatformTools(
  p:
    | Principal
    | { routeScope: "/"; principal: Principal }
    | { routeScope: "/orphansservice"; service: ScopedContext }
) {
  if (!("routeScope" in p)) {
    return existing(p);
  }
  if (p.routeScope === "/") {
    return existing(p.principal);
  }
  if (
    p.routeScope !== "/orphansservice" ||
    p.service.binding.routeScope !== "/orphansservice"
  ) {
    throw new Error("scope_not_configured");
  }
  return createScopedServiceTools(p.service);
}
