import "server-only";

import { and, eq } from "drizzle-orm";

import { db as queriesModuleDb } from "@/lib/db/queries";
import { agentProject } from "@/lib/db/schema";
import { commanderActiveDb } from "@/lib/db/tenant-context";

export const EVOLUTION_PROJECT_NAME = "ZOOKA Evolution";

/** The workspace's evolution project, created once; the name is unique per workspace. */
export async function ensureEvolutionProject(
  organizationId: string
): Promise<string> {
  // Inside a commander scope (scheduler trigger) use its tenant transaction; otherwise the request's.
  const db =
    (commanderActiveDb() as typeof queriesModuleDb | null) ?? queriesModuleDb;
  await db
    .insert(agentProject)
    .values({
      organizationId,
      name: EVOLUTION_PROJECT_NAME,
      summary:
        "Daily self-improvement specifications produced by the native evolution cycle.",
      createdBy: "zooka-evolution",
    })
    .onConflictDoNothing();
  const [row] = await db
    .select({ id: agentProject.id })
    .from(agentProject)
    .where(
      and(
        eq(agentProject.organizationId, organizationId),
        eq(agentProject.name, EVOLUTION_PROJECT_NAME)
      )
    )
    .limit(1);
  if (!row) {
    throw new Error("evolution_project_unavailable");
  }
  return row.id;
}
