/**
 * Catalog metadata only. No credentials, provider I/O, policy decisions or spend
 * authorization. A listed model is not an admitted execution.
 *
 * Vercel public model catalog checked 2026-12-25:
 * https://vercel.com/ai-gateway/models
 *
 * Nano Banana models are language models with the image-generation capability.
 * They return generated files via generateText/streamText, not imageModel:
 * https://vercel.com/changelog/gemini-nano-banana-3-now-available-on-ai-gateway
 */
const GATEWAY_IMAGE_MODELS = [
  {
    id: "bfl/flux-2-pro",
    role: "legacy-default",
    catalogType: "image",
    protocol: "imageModel",
    referenceOutput1KUsd: null,
  },
  {
    id: "bfl/flux-2-klein-4b",
    role: "economy-candidate",
    catalogType: "image",
    protocol: "imageModel",
    referenceOutput1KUsd: null,
  },
  {
    id: "openai/gpt-image-2.6-sunburst",
    role: "quality-candidate",
    catalogType: "image",
    protocol: "imageModel",
    referenceOutput1KUsd: null,
  },
  {
    id: "openai/gpt-image-2.6-flare",
    role: "interactive-candidate",
    catalogType: "image",
    protocol: "imageModel",
    referenceOutput1KUsd: null,
  },
  {
    id: "google/gemini-3-pro-image",
    role: "quality-candidate",
    catalogType: "language",
    protocol: "generated-files",
    referenceOutput1KUsd: "0.1344",
  },
  {
    id: "google/gemini-3.1-flash-image",
    role: "interactive-candidate",
    catalogType: "language",
    protocol: "generated-files",
    referenceOutput1KUsd: "0.067",
  },
  {
    id: "google/gemini-3.1-flash-lite-image",
    role: "economy-candidate",
    catalogType: "language",
    protocol: "generated-files",
    referenceOutput1KUsd: "0.034",
  },
  {
    id: "google/gemini-nano-banana-2.1",
    role: "interactive-candidate",
    catalogType: "language",
    protocol: "generated-files",
    referenceOutput1KUsd: "0.0336",
  },
  {
    id: "google/gemini-nano-banana-3",
    role: "quality-candidate",
    catalogType: "language",
    protocol: "generated-files",
    referenceOutput1KUsd: "0.0336",
  },
] as const;

type GatewayImageModel = (typeof GATEWAY_IMAGE_MODELS)[number];

const LEGACY_DEFAULT = GATEWAY_IMAGE_MODELS[0];

interface ObservedGatewayModel {
  readonly id: string;
  readonly type: string;
  readonly tags: readonly string[];
}

interface ReferencePrice {
  readonly usd: string;
  readonly size: "1K";
  readonly basis: "image-output-only";
  readonly observedDate: "2026-12-25";
  readonly source: "vercel-public-model-catalog";
  readonly isExecutableQuote: false;
}

type ImageModelSelection =
  | {
      status: "catalog-only";
      modelId: GatewayImageModel["id"];
      role: GatewayImageModel["role"];
      catalogType: GatewayImageModel["catalogType"];
      protocol: GatewayImageModel["protocol"];
      catalogPresent: boolean;
      referencePrice: ReferencePrice | null;
      source: "default" | "explicit";
      runtimeSupport: "existing-default" | "candidate-not-wired";
      executionAuthorized: false;
      reason: "monetary-reservation-and-acceptance-required";
    }
  | {
      status: "unsupported";
      executionAuthorized: false;
      reason: "unknown-model";
    };

/**
 * Select descriptive metadata only. Reference output prices omit other usage
 * (e.g. text input/output and thinking), can change, and never authorize spend.
 * ID, catalog type and capability must all match to show catalog presence.
 */
export function selectGatewayImageModelMetadata(
  requestedModel: unknown,
  observedGatewayCatalog: readonly ObservedGatewayModel[]
): ImageModelSelection {
  // Only absence (undefined) identifies the legacy/default display choice.
  // No trimming, coercion, unknown-model substitution or provider fallback.
  const offer =
    requestedModel === undefined
      ? LEGACY_DEFAULT
      : GATEWAY_IMAGE_MODELS.find(({ id }) => id === requestedModel);

  if (!offer) {
    return {
      status: "unsupported",
      executionAuthorized: false,
      reason: "unknown-model",
    };
  }

  return {
    status: "catalog-only",
    modelId: offer.id,
    role: offer.role,
    catalogType: offer.catalogType,
    protocol: offer.protocol,
    catalogPresent: observedGatewayCatalog.some(
      (entry) =>
        entry.id === offer.id &&
        entry.type === offer.catalogType &&
        entry.tags.includes("image-generation")
    ),
    referencePrice:
      offer.referenceOutput1KUsd === null
        ? null
        : {
            usd: offer.referenceOutput1KUsd,
            size: "1K",
            basis: "image-output-only",
            observedDate: "2026-12-25",
            source: "vercel-public-model-catalog",
            isExecutableQuote: false,
          },
    source: requestedModel === undefined ? "default" : "explicit",
    runtimeSupport:
      offer.id === LEGACY_DEFAULT.id
        ? "existing-default"
        : "candidate-not-wired",
    executionAuthorized: false,
    reason: "monetary-reservation-and-acceptance-required",
  };
}
