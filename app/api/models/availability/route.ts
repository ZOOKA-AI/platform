import { NextResponse } from "next/server";

import { unavailableModelIds } from "@/lib/ai/model-availability";
import { chatModels } from "@/lib/ai/models";
import { GATEWAY_FALLBACK_MODEL } from "@/lib/ai/providers";
import { delistedModelIds, gatewayDeniedModelIds } from "@/lib/ai/routing/registry";

/**
 * Model ids this deployment cannot serve, so the selector can hide them instead
 * of letting a user send a message that is bound to fail. Booleans only: no
 * provider names beyond the public model ids, and nothing about any key.
 */
export function GET() {
  return NextResponse.json(
    {
      // Plus ids the AI Gateway no longer serves: picking one only ever produced the fallback
      // model's answer under the chosen model's name.
      unavailable: [
        ...new Set([
          ...unavailableModelIds(chatModels.map((model) => model.id), process.env),
          ...delistedModelIds(),
          ...gatewayDeniedModelIds(),
        ]),
      ],
      // The model a denied manual pick is served by, so the selector can name it honestly.
      fallback: GATEWAY_FALLBACK_MODEL,
    },
    { headers: { "Cache-Control": "public, max-age=300" } }
  );
}
