import { describe, expect, it } from "vitest";
import {
  googleWorkspaceAccess,
  googleWorkspaceProvider,
} from "@/components/google-workspace-consent-notice";
import {
  type GoogleConsentProfile,
  googleWorkspaceHandoffProfile,
  requestedGoogleConsent,
} from "@/lib/integrations/google-drive/consent-profile";
import {
  GOOGLE_CONSENT_SCOPES,
  requestedGoogleConsent as serverConsent,
} from "@/lib/integrations/google-drive/token-response";

const path = "/api/integrations/google-drive/connect";
const choices = [null, "read", "full", "unknown", ""] as const;
const profiles: Record<string, Array<GoogleConsentProfile | null>> = {
  "": ["workspace", "workspace-read", "workspace", null, null],
  drive: ["drive", "drive", "drive", null, null],
  gmail: ["gmail", "gmail-read", "gmail", null, null],
  calendar: ["calendar", null, "calendar", null, null],
  unknown: [null, null, null, null, null],
};

describe("Google consent contract shared by server and disclosure", () => {
  for (const [product, expected] of Object.entries(profiles)) {
    for (const [index, access] of choices.entries()) {
      it(`classifies product=${product || "(combined)"} access=${access ?? "(default)"}`, () => {
        const params = new URLSearchParams({ returnTo: "/chat/qa" });
        if (product) {
          params.set("product", product);
        }
        if (access !== null) {
          params.set("access", access);
        }
        const href = `${path}?${params}`;
        const profile = expected[index];
        expect(requestedGoogleConsent(params)).toBe(profile);
        expect(serverConsent(params)).toBe(profile);
        expect(googleWorkspaceHandoffProfile(href)).toBe(profile);
        if (!profile) {
          expect(googleWorkspaceAccess(href)).toBeNull();
          expect(googleWorkspaceProvider(href)).toBeNull();
          return;
        }
        expect(GOOGLE_CONSENT_SCOPES[profile].length).toBeGreaterThan(0);
        expect(googleWorkspaceAccess(href)).toBe(
          ["drive", "gmail-read", "workspace-read"].includes(profile)
            ? "read"
            : "full"
        );
        expect(googleWorkspaceProvider(href)).toBe(
          profile === "drive"
            ? "google_drive"
            : profile === "calendar"
              ? "google_calendar"
              : profile === "gmail" || profile === "gmail-read"
                ? "gmail"
                : null
        );
      });
    }
  }

  it.each([
    "product=drive&product=gmail",
    "access=read&access=full",
    "product=drive&access=read&access=read",
    "product=",
    "product=calendar&access=read",
  ])("rejects invalid or ambiguous handoffs: %s", (query) => {
    expect(serverConsent(new URLSearchParams(query))).toBeNull();
    expect(googleWorkspaceHandoffProfile(`${path}?${query}`)).toBeNull();
    expect(googleWorkspaceAccess(`${path}?${query}`)).toBeNull();
    expect(googleWorkspaceProvider(`${path}?${query}`)).toBeNull();
  });

  it.each([
    `https://example.invalid${path}?product=drive`,
    `//example.invalid${path}`,
    `${path}/other`,
    `${path}?product=gmail#fragment`,
    "/api/integrations/google-growth/connect",
    "/api/integrations/github/connect",
  ])("does not classify unrelated or ambiguous URLs: %s", (href) => {
    expect(googleWorkspaceHandoffProfile(href)).toBeNull();
    expect(googleWorkspaceAccess(href)).toBeNull();
    expect(googleWorkspaceProvider(href)).toBeNull();
  });

  it("keeps the combined default selection explicit", () => {
    expect(googleWorkspaceHandoffProfile(path)).toBe("workspace");
    expect(googleWorkspaceAccess(path)).toBe("full");
    expect(googleWorkspaceProvider(path)).toBeNull();
  });
});
