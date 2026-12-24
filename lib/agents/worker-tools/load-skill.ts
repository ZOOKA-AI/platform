import type { WorkerTool } from "@/lib/agents/worker-types";
import {
  loadWorkspaceSkill,
  loadWorkspaceSkillBundle,
} from "@/lib/ai/tools/load-skill";

export const loadSkill: WorkerTool = {
  name: "load_skill",
  description:
    "Reads instructions for one enabled workspace skill or an ordered bundle of skills.",
  readOnly: true,
  timeoutMs: 10_000,
  maxAttempts: 1,
  async run({ organizationId, payload, signal }) {
    if (signal.aborted) {
      return {
        ok: false,
        summary: "The run was cancelled before it started.",
        error: "aborted",
      };
    }
    if (payload.names !== undefined) {
      if (payload.name !== undefined) {
        return {
          ok: false,
          summary: "Choose a skill name or an ordered list.",
          error: "invalid_payload",
        };
      }
      const bundle = await loadWorkspaceSkillBundle(
        organizationId,
        payload.names
      );
      if (bundle.error !== undefined) {
        return {
          ok: false,
          summary: "The selected skill bundle could not be loaded.",
          error: bundle.error,
        };
      }
      return {
        ok: true,
        summary: "Loaded ordered workspace skill instructions.",
        evidence: bundle,
      };
    }
    if (typeof payload.name !== "string" || payload.name.length === 0) {
      return {
        ok: false,
        summary: "A skill name is required.",
        error: "invalid_payload",
      };
    }
    const skill = await loadWorkspaceSkill(organizationId, payload.name);
    if (skill.error !== undefined) {
      return {
        ok: false,
        summary: "The skill is unavailable in this workspace.",
        error: skill.error,
      };
    }
    return {
      ok: true,
      summary: "Loaded workspace skill instructions.",
      evidence: skill,
    };
  },
};
