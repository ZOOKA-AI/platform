import "server-only";

import { tool } from "ai";
import {
  routeScopeSchema,
  scopeProfiles,
  type RouteScope,
} from "@/lib/ai/agent/route-scope";
import { structuredSummarySchema } from "@/lib/ai/platform-cards";
import type { TenantRunner } from "@/lib/db/tenant";
import { createAccountRecordTools } from "./account-records";
import { createSearchKnowledgeBase } from "./knowledge-base-search";
import { createRetrieveVerifiedSources } from "./verified-sources";
import {
  createWorkflowAutomationTools,
  type WorkflowAuthority,
} from "./workflow-automation";

export type { RouteScope };
type Principal = { organizationId: string; userId: string; chatId: string };
type Platform = Principal & { routeScope: "/" };
type Orphans = Principal & {
  routeScope: "/orphansservice";
  orphansRunner: TenantRunner;
  authority: WorkflowAuthority;
};

function commonTools(context: Platform | Orphans) {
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

// Identity, route and the dedicated DB runner are supplied by the authenticated
// server entry point. A model or browser cannot select an account or a database.
export function createPlatformTools(context: Platform): ReturnType<
  typeof commonTools
> & {
  search_knowledge_base: ReturnType<typeof createSearchKnowledgeBase>;
};
export function createPlatformTools(context: Orphans): ReturnType<
  typeof commonTools
> & {
  retrieve_verified_sources: ReturnType<typeof createRetrieveVerifiedSources>;
};
export function createPlatformTools(context: Platform | Orphans) {
  const profile = scopeProfiles[routeScopeSchema.parse(context.routeScope)];
  const common = commonTools(context);
  return profile.protectedSources
    ? { ...common, retrieve_verified_sources: createRetrieveVerifiedSources() }
    : { ...common, search_knowledge_base: createSearchKnowledgeBase(context) };
}
