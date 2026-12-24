import "server-only";

import { tool } from "ai";
import { routeScopeSchema, scopeProfiles } from "@/lib/ai/agent/route-scope";
import { structuredSummarySchema } from "@/lib/ai/platform-cards";
import type { TenantRunner } from "@/lib/db/tenant";
import { createAccountRecordTools } from "./account-records";
import { createSearchKnowledgeBase } from "./knowledge-base-search";
import { createPlatformTools as existing } from "./platform";
import {
  createScopedServiceTools,
  type ScopedContext,
} from "./scoped-services";
import { createRetrieveVerifiedSources } from "./verified-sources";
import {
  createWorkflowAutomationTools,
  type WorkflowAuthority,
} from "./workflow-automation";

type Principal = Parameters<typeof existing>[0];
interface SharedPrincipal {
  organizationId: string;
  userId: string;
  chatId: string;
}
type SharedPlatform = SharedPrincipal & { routeScope: "/" };
type SharedOrphans = SharedPrincipal & {
  routeScope: "/orphansservice";
  orphansRunner: TenantRunner;
  authority: WorkflowAuthority;
};

function sharedTools(context: SharedPlatform | SharedOrphans) {
  const isolated = context.routeScope === "/orphansservice";
  return {
    ...createAccountRecordTools(
      context,
      isolated ? { orphansRunner: context.orphansRunner } : undefined
    ),
    ...createWorkflowAutomationTools({
      ...context,
      routeScope: isolated ? "/orphansservice" : "platform",
    }),
    present_structured_summary: tool({
      description:
        "Format sourced facts as a summary or price table. This tool performs no external action.",
      inputSchema: structuredSummarySchema,
      execute: async (input) => ({ success: true, card: input }),
    }),
  };
}

export function createSharedAgentTools(context: SharedPlatform): ReturnType<
  typeof sharedTools
> & {
  search_knowledge_base: ReturnType<typeof createSearchKnowledgeBase>;
};
export function createSharedAgentTools(context: SharedOrphans): ReturnType<
  typeof sharedTools
> & {
  retrieve_verified_sources: ReturnType<typeof createRetrieveVerifiedSources>;
};
export function createSharedAgentTools(
  context: SharedPlatform | SharedOrphans
) {
  const profile = scopeProfiles[routeScopeSchema.parse(context.routeScope)];
  const common = sharedTools(context);
  return profile.protectedSources
    ? { ...common, retrieve_verified_sources: createRetrieveVerifiedSources() }
    : { ...common, search_knowledge_base: createSearchKnowledgeBase(context) };
}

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
