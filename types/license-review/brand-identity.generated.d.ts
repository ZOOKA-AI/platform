/**
 * Compile-time contract for the single generated input consumed by
 * lib/legal-entity.ts. No data or implementation. Only tsconfig.review.json
 * resolves this directory as a sibling of lib. The default config, CI and
 * Next must still resolve the actual .ts written by the official unsealer.
 */
export declare const IDENTITY: {
  readonly legalNameEn: string;
  readonly address: string;
  readonly legalNameAr?: string | null;
  readonly addressAr?: string | null;
  readonly phoneE164?: string | null;
  readonly phoneDisplay?: string | null;
};
