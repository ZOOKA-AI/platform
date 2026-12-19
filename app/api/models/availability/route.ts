import { type NextRequest, NextResponse } from "next/server";

import { unavailableModelIds } from "@/lib/ai/model-availability";
import { chatModels } from "@/lib/ai/models";
import { GATEWAY_FALLBACK_MODEL, gatewayCreditProbe } from "@/lib/ai/providers";
import { refreshGatewayCreditWithin } from "@/lib/ai/routing/gateway-credit";
import { isAccessDenied, isCircuitOpen } from "@/lib/ai/routing/health";
import {
  delistedModelIds,
  gatewayDeniedModelIds,
  registryModel,
} from "@/lib/ai/routing/registry";
import { messageUnits } from "@/lib/ai/usage-units";

/**
 * Model ids this deployment cannot serve, so the selector can hide them instead
 * of letting a user send a message that is bound to fail. Booleans only: no
 * provider names beyond the public model ids, and nothing about any key.
 */
export async function GET(request: NextRequest) {
  const ids = chatModels.map((model) => model.id);
  const health = {
    coolingDown: ids.filter((id) => isCircuitOpen(id)),
    accessDenied: ids.filter((id) => isAccessDenied(id)),
  };
  // Opening the picker refreshes the local circuit only, never a paid provider probe.
  const headers = { "Cache-Control": "private, no-store" };
  if (request.nextUrl.searchParams.get("health") === "1") {
    return NextResponse.json(health, { headers });
  }

  // Credit models are listed as available only after the gateway answered one (computed).
  const probe = gatewayCreditProbe();
  await refreshGatewayCreditWithin(probe);
  const denied = gatewayDeniedModelIds();
  return NextResponse.json(
    {
      // Plus ids the AI Gateway no longer serves: picking one only ever produced the fallback
      // model's answer under the chosen model's name.
      unavailable: [
        ...new Set([
          ...unavailableModelIds(ids, process.env),
          ...delistedModelIds(),
          ...denied,
        ]),
      ],
      ...health,
      // Of those, the ones waiting only for AI Gateway credit, so the picker can say so.
      // Only where the gateway serves them: elsewhere credit would not help, and the picker says so.
      needsCredit: probe
        ? denied.filter((id) => !registryModel(id)?.awaitingAccessVerification)
        : [],
      // Quota units one typical message uses on each model, per plan (usage-units.ts).
      unitsByPlan: Object.fromEntries(
        (["free", "pro", "business"] as const).map((plan) => [
          plan,
          Object.fromEntries(
            chatModels.map((model) => [
              model.id,
              messageUnits(model.id, undefined, plan),
            ])
          ),
        ])
      ),
      // The model a denied manual pick is served by, so the selector can name it honestly.
      fallback: GATEWAY_FALLBACK_MODEL,
    },
    { headers: { "Cache-Control": "public, max-age=300" } }
  );
}
