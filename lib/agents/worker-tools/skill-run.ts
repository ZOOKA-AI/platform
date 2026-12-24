import {
  OPS_SKILLS,
  type SkillMode,
  skillReadiness,
} from "@/lib/skills/ops-catalog";
import { toolPayloadFor } from "../tool-payload";
import { agentAllowsTool } from "../tool-policy";
import type { WorkerTool, WorkerToolResult } from "../worker-types";
import { redact } from "../worker-types";

/**
 * Runs an operational skill by executing the real worker tools it declares, in order.
 *
 * A skill is not a prompt: it is a sequence of registered tools. Rules:
 * - only read-only modes run here, and only read-only tools; changes go through approvals;
 * - every step must also be assigned to the running agent. Running a skill never grants a
 *   tool the agent was not given, so skill_run cannot be used to reach around a restriction;
 * - each step reports its own outcome. The run is ok only when every step is ok, and a failed
 *   or refused step is never hidden behind a summary.
 */
const RUNNABLE_MODES: SkillMode[] = ["read_only", "dry_run", "test", "monitor"];

export const SKILL_RUN_TOOL = "skill_run";

interface StepResult {
  tool: string;
  ok: boolean;
  summary: string;
  error?: string;
  evidence?: unknown;
}

export const skillRun: WorkerTool = {
  name: SKILL_RUN_TOOL,
  readOnly: true,
  timeoutMs: 110_000,
  maxAttempts: 1,
  description:
    "Runs a ZOOKA operational skill from the skills catalog in a read-only mode by executing the real tools it declares, and reports each step. Each step must be assigned to this agent.",
  async run(context): Promise<WorkerToolResult> {
    const { payload, signal } = context;
    const skillId =
      typeof payload.skillId === "string" ? payload.skillId.trim() : "";
    const mode = (
      typeof payload.mode === "string" ? payload.mode : "read_only"
    ) as SkillMode;
    const skill = OPS_SKILLS.find((s) => s.id === skillId);
    if (!skill) {
      return {
        ok: false,
        summary: skillId
          ? `Unknown skill "${skillId}".`
          : "No skill was named. Write: skill_run <skill-id>.",
        error: "unknown_skill",
      };
    }
    if (!(RUNNABLE_MODES.includes(mode) && skill.modes.includes(mode))) {
      return {
        ok: false,
        summary: `Mode "${mode}" is not available for ${skill.id} here. Read-only modes run directly; changes need an approval.`,
        error: "mode_not_allowed",
      };
    }
    // Imported lazily: the registry imports this tool, so a static import would be a cycle.
    const { WORKER_TOOLS } = await import("../worker");
    const readiness = skillReadiness(skill, new Set(Object.keys(WORKER_TOOLS)));
    if (readiness.status === "NOT_READY") {
      return {
        ok: false,
        summary: `${skill.nameEn} is not ready: missing ${readiness.missingTools.join(", ")}.`,
        error: "skill_not_ready",
      };
    }
    // Checked before any step runs: a skill either runs with tools this agent already has, or
    // not at all. Partial runs on a partial assignment would read as a weak pass.
    const unassigned = skill.requiredTools.filter(
      (name) => !agentAllowsTool({ allowedTools: context.allowedTools }, name)
    );
    if (unassigned.length > 0) {
      return {
        ok: false,
        summary: `${skill.nameEn} needs tools this agent is not assigned: ${unassigned.join(", ")}.`,
        error: "skill_tools_not_assigned",
      };
    }

    const perTool =
      payload.toolPayloads && typeof payload.toolPayloads === "object"
        ? (payload.toolPayloads as Record<string, Record<string, unknown>>)
        : {};
    const steps: StepResult[] = [];
    for (const toolName of skill.requiredTools) {
      if (signal.aborted) {
        steps.push({
          tool: toolName,
          ok: false,
          summary: "Cancelled before this step.",
          error: "aborted",
        });
        break;
      }
      const tool = WORKER_TOOLS[toolName];
      if (!tool || toolName === SKILL_RUN_TOOL || !tool.readOnly) {
        steps.push({
          tool: toolName,
          ok: false,
          summary: "Not runnable from a skill.",
          error: "tool_refused",
        });
        continue;
      }
      try {
        // Same resolution as a task naming the tool directly: the tool's defaults plus only the
        // keys it declares, so a skill cannot pass a step anything the tool would not accept.
        const result = await tool.run({
          ...context,
          payload: toolPayloadFor(toolName, perTool[toolName] ?? null),
        });
        // Abort is cooperative: a tool can resolve successfully after its deadline.
        // Never retain that late result as evidence or run another step.
        if (signal.aborted) {
          return {
            ok: false,
            summary: "Skill execution was interrupted during a step.",
            error: "aborted",
          };
        }
        steps.push(
          result.ok
            ? {
                tool: toolName,
                ok: true,
                summary: result.summary,
                evidence: result.evidence,
              }
            : {
                tool: toolName,
                ok: false,
                summary: result.summary,
                error: result.error,
              }
        );
      } catch (error) {
        if (signal.aborted) {
          return {
            ok: false,
            summary: "Skill execution was interrupted during a step.",
            error: "aborted",
          };
        }
        steps.push({
          tool: toolName,
          ok: false,
          summary: "The step threw an error.",
          error: redact(
            error instanceof Error ? error.message : String(error)
          ).slice(0, 300),
        });
      }
    }

    if (signal.aborted) {
      return {
        ok: false,
        summary: "Skill execution was interrupted.",
        error: "aborted",
      };
    }
    const passed = steps.filter((s) => s.ok).length;
    const allOk =
      steps.length > 0 &&
      steps.length === skill.requiredTools.length &&
      passed === steps.length;
    const evidence = {
      skillId: skill.id,
      version: skill.version,
      mode,
      passed,
      total: steps.length,
      steps,
    };
    if (allOk) {
      return {
        ok: true,
        summary: `[${skill.id}] ${skill.nameEn}: ${passed}/${steps.length} steps passed.`,
        evidence,
      };
    }
    const failures = steps
      .filter((s) => !s.ok)
      .map((s) => `${s.tool}: ${s.error ?? "failed"}`)
      .join("; ");
    return {
      ok: false,
      summary: `[${skill.id}] ${skill.nameEn}: ${passed}/${steps.length} steps passed. ${failures}`,
      error: "skill_steps_failed",
    };
  },
};
