import { normalizeModelId } from "../model-aliases";
import type { TaskClassification, TaskType } from "./classifier";
import { gatewayCreditActive } from "./gateway-credit";
import { isAccessDenied, isCircuitOpen } from "./health";
import {
  costUsd,
  MODEL_REGISTRY,
  type ModelTier,
  type RegistryModel,
  registryModel,
} from "./registry";

/**
 * Smart model router.
 *
 * The user picks a routing mode from the model picker ("route:auto", "route:fast", ...) or a
 * concrete model. Current manual choices stay unchanged. A retired choice
 * must pass admission or resolve to a verified, affordable fallback.
 *
 * Candidates must be listed by the gateway, servable by this deployment, allowed by the plan,
 * closed-circuit, and support what the task needs (tools for agent work, vision for images).
 * Among candidates with a known estimate within the ceiling, the mode decides the order.
 * A refused automatic route must not become a request for the platform default.
 */
export const ROUTING_MODES = [
  "auto",
  "fast",
  "balanced",
  "powerful",
  "economy",
  "manual",
] as const;
export type RoutingMode = (typeof ROUTING_MODES)[number];

export const ROUTE_PREFIX = "route:";

export function parseRoutingSelection(selected: string): RoutingMode {
  if (!selected.startsWith(ROUTE_PREFIX)) {
    return "manual";
  }
  const mode = selected.slice(ROUTE_PREFIX.length) as RoutingMode;
  return (ROUTING_MODES as readonly string[]).includes(mode) &&
    mode !== "manual"
    ? mode
    : "auto";
}

const TIER_RANK: Record<ModelTier, number> = {
  economy: 0,
  fast: 1,
  balanced: 2,
  powerful: 3,
};

/** Output tokens expected per task type, for the cost estimate only. */
const EXPECTED_OUTPUT: Record<TaskType, number> = {
  CHAT: 400,
  REASONING: 1200,
  CODING: 1500,
  DEBUGGING: 1200,
  RESEARCH: 900,
  DATA_ANALYSIS: 1000,
  DOCUMENTS: 1200,
  VISION: 500,
  IMAGE_GENERATION: 300,
  VIDEO_GENERATION: 300,
  AUTOMATION: 700,
  AGENT_EXECUTION: 900,
};

/** Tier AUTO aims for, by task and complexity. */
function autoTier(task: TaskClassification): ModelTier {
  if (task.complexity === "high") {
    return "powerful";
  }
  switch (task.type) {
    case "CODING":
    case "DEBUGGING":
    case "REASONING":
    case "DATA_ANALYSIS":
      return task.complexity === "medium" ? "balanced" : "fast";
    case "AGENT_EXECUTION":
    case "AUTOMATION":
    case "DOCUMENTS":
    case "VISION":
      return "balanced";
    case "RESEARCH":
      return "fast";
    default:
      return task.complexity === "low" ? "economy" : "fast";
  }
}

export interface RouteInput {
  mode: RoutingMode;
  manualModelId?: string;
  task: TaskClassification;
  /** Rough prompt size; chars / 4 of the text sent. */
  inputTokens: number;
  allowPaid: boolean;
  /** Ids this deployment cannot serve (missing provider key). */
  unavailable: ReadonlySet<string>;
  /** Max estimated USD for this request. */
  costCeilingUsd: number;
}

export interface RouteDecision {
  mode: RoutingMode;
  modelId: string;
  reason: string;
  estimatedCostUsd: number | null;
  candidates: string[];
  rejected: Array<{ id: string; why: string }>;
}

export class NoEligibleModelError extends Error {
  constructor() {
    super(
      "No eligible model has a verified estimate within the request ceiling."
    );
  }
}

function rejectionReason(
  model: RegistryModel,
  input: RouteInput,
  estimate: number | null
): string | null {
  if (!model.listed || input.unavailable.has(model.id)) {
    return "provider not configured or model not listed";
  }
  if (model.awaitingAccessVerification) {
    return "model access unverified";
  }
  if (
    (model.gatewayAccess === "credit" && !gatewayCreditActive()) ||
    isAccessDenied(model.id)
  ) {
    return "gateway account has no credit for this model";
  }
  if (model.paid && !input.allowPaid) {
    return "needs a paid plan";
  }
  if (!model.tools || (input.task.needsVision && !model.vision)) {
    return model.tools ? "no vision" : "no tool calling";
  }
  if (
    model.contextWindow !== null &&
    input.inputTokens > model.contextWindow * 0.8
  ) {
    return "context too small";
  }
  if (isCircuitOpen(model.id)) {
    return "circuit open after recent failures";
  }
  if (estimate === null || estimate > input.costCeilingUsd) {
    return "price unknown or estimate exceeds the request ceiling";
  }
  return null;
}

function routeManual(input: RouteInput, originalId: string): RouteDecision {
  const modelId = normalizeModelId(originalId);
  const target = registryModel(modelId);
  const estimate = costUsd(
    modelId,
    input.inputTokens,
    EXPECTED_OUTPUT[input.task.type]
  );
  const retired = originalId !== modelId;
  if (retired) {
    if (
      !target ||
      !Number.isFinite(input.costCeilingUsd) ||
      input.costCeilingUsd < 0 ||
      estimate === null
    ) {
      throw new NoEligibleModelError();
    }
    const denied = rejectionReason(target, input, estimate);
    if (denied) {
      const unavailable = new Set(input.unavailable);
      for (const model of MODEL_REGISTRY) {
        if (model.gatewayAccess !== "verified") {
          unavailable.add(model.id);
        }
      }
      const fallback = routeModel({
        ...input,
        mode: "auto",
        allowPaid: false,
        task: {
          ...input.task,
          needsVision: input.task.needsVision || target.vision,
        },
        unavailable,
        costCeilingUsd: Math.min(input.costCeilingUsd, estimate),
      });
      return {
        ...fallback,
        mode: "manual",
        reason: `manual: saved selection fallback (${denied}). ${fallback.reason}`,
      };
    }
  } else if (target?.awaitingAccessVerification) {
    throw new NoEligibleModelError();
  }
  return {
    mode: "manual",
    modelId,
    reason: retired
      ? "manual: saved selection resolved to an eligible replacement"
      : "manual: the user chose this model",
    estimatedCostUsd: estimate,
    candidates: [modelId],
    rejected: [],
  };
}

export function routeModel(input: RouteInput): RouteDecision {
  const outputTokens = EXPECTED_OUTPUT[input.task.type];
  if (input.mode === "manual" && input.manualModelId) {
    return routeManual(input, input.manualModelId);
  }

  if (!Number.isFinite(input.costCeilingUsd) || input.costCeilingUsd < 0) {
    throw new NoEligibleModelError();
  }
  const cost = (model: RegistryModel) =>
    costUsd(model.id, input.inputTokens, outputTokens) ??
    Number.POSITIVE_INFINITY;
  const rejected: Array<{ id: string; why: string }> = [];
  const eligible: RegistryModel[] = [];
  for (const model of MODEL_REGISTRY) {
    const why = rejectionReason(
      model,
      input,
      costUsd(model.id, input.inputTokens, outputTokens)
    );
    if (why) {
      rejected.push({ id: model.id, why });
    } else {
      eligible.push(model);
    }
  }
  if (eligible.length === 0) {
    throw new NoEligibleModelError();
  }

  let ordered: RegistryModel[];
  let why: string;
  switch (input.mode) {
    case "economy":
      ordered = [...eligible].sort((a, b) => cost(a) - cost(b));
      why = "economy: cheapest model that supports the task";
      break;
    case "fast":
      ordered = [...eligible].sort(
        (a, b) =>
          Math.abs(TIER_RANK[a.tier] - 1) - Math.abs(TIER_RANK[b.tier] - 1) ||
          cost(a) - cost(b)
      );
      why = "fast: speed tier first";
      break;
    case "powerful":
      ordered = [...eligible].sort(
        (a, b) =>
          b.quality - a.quality ||
          TIER_RANK[b.tier] - TIER_RANK[a.tier] ||
          cost(a) - cost(b)
      );
      why = "powerful: highest declared quality";
      break;
    case "balanced":
      ordered = [...eligible]
        .sort(
          (a, b) =>
            b.quality / Math.max(cost(a), 1e-6) -
            a.quality / Math.max(cost(b), 1e-6)
        )
        .sort(
          (a, b) =>
            Math.abs(TIER_RANK[a.tier] - 2) - Math.abs(TIER_RANK[b.tier] - 2)
        );
      why = "balanced: balanced tier, best quality per dollar";
      break;
    default: {
      const targetTier = autoTier(input.task);
      const target = TIER_RANK[targetTier];
      const shortfall = (model: RegistryModel) =>
        Math.max(0, target - TIER_RANK[model.tier]);
      ordered = [...eligible].sort(
        (a, b) =>
          shortfall(a) - shortfall(b) ||
          cost(a) - cost(b) ||
          b.quality - a.quality
      );
      why =
        shortfall(ordered[0]) === 0
          ? `auto: ${input.task.type} (${input.task.complexity}); cheapest model meeting the ${targetTier} tier`
          : `auto: ${input.task.type} (${input.task.complexity}); no eligible ${targetTier} model, using the best available tier`;
    }
  }

  const chosen = ordered[0];
  if (input.task.needsTools) {
    why += "; needs tool calling";
  }
  if (input.task.needsVision) {
    why += "; needs vision";
  }

  return {
    mode: input.mode,
    modelId: chosen.id,
    reason: why,
    estimatedCostUsd: costUsd(chosen.id, input.inputTokens, outputTokens),
    candidates: ordered.map((model) => model.id),
    rejected,
  };
}

/** Per-request USD ceiling by plan. A guard against runaway cost, not a price. */
export function costCeilingFor(plan: string): number {
  if (plan === "business") {
    return 0.1;
  }
  if (plan === "pro") {
    return 0.05;
  }
  return 0.01;
}
