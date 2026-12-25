import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { getGoogleDriveCallbackFeedback } from "@/lib/integrations/google-drive/callback-feedback";
import {
  createGoogleDriveOAuthState,
  GOOGLE_OAUTH_STATE_TTL_SECONDS,
  verifyGoogleDriveOAuthState,
} from "@/lib/integrations/google-drive/oauth-state";
import {
  GOOGLE_CONSENT_SCOPES,
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
  grantedGoogleScopes,
  isRevokedGoogleDriveGrant,
  parseGoogleDriveTokens,
  requestedGoogleConsent,
} from "@/lib/integrations/google-drive/token-response";

test("only an invalid_grant refresh failure marks a Drive grant revoked", () => {
  assert.equal(isRevokedGoogleDriveGrant("invalid_grant"), true);
  assert.equal(isRevokedGoogleDriveGrant("invalid_client"), false);
  assert.equal(isRevokedGoogleDriveGrant("invalid_scope"), false);
  assert.equal(isRevokedGoogleDriveGrant(undefined), false);
});

test("Google Drive callback feedback is localized and ignores unknown values", () => {
  assert.match(getGoogleDriveCallbackFeedback("error", "ar") ?? "", /OAuth/);
  assert.match(
    getGoogleDriveCallbackFeedback("cancelled", "en") ?? "",
    /cancelled/
  );
  assert.equal(getGoogleDriveCallbackFeedback("unexpected", "en"), null);
});

test("Google badges reflect each granted scope rather than inheriting Drive access", async () => {
  const {
    googleProvidersForScopes,
    GOOGLE_GMAIL_SCOPE,
    GOOGLE_CALENDAR_SCOPE,
  } = await import("@/lib/integrations/google-drive/token-response");
  assert.deepEqual(googleProvidersForScopes(GOOGLE_DRIVE_SCOPE), [
    "google_drive",
  ]);
  assert.deepEqual(
    googleProvidersForScopes(`${GOOGLE_DRIVE_SCOPE} ${GOOGLE_GMAIL_SCOPE}`),
    ["google_drive", "gmail"]
  );
  assert.deepEqual(
    googleProvidersForScopes(
      `${GOOGLE_DRIVE_SCOPE} ${GOOGLE_GMAIL_SCOPE} ${GOOGLE_GMAIL_SEND_SCOPE} ${GOOGLE_CALENDAR_SCOPE}`
    ),
    ["google_drive", "gmail", "google_calendar"]
  );
  assert.deepEqual(googleProvidersForScopes(""), []);
});

const actorOrg = "10000000-0000-4000-8000-000000000001";
const actorUser = "20000000-0000-4000-8000-000000000001";
const fixtureSecret = "synthetic-state";

test("state protects the actor, consent selection and nonce", async () => {
  const { cookie, nonce } = await createGoogleDriveOAuthState(
    actorOrg,
    actorUser,
    fixtureSecret,
    "workspace-read"
  );
  assert.deepEqual(
    await verifyGoogleDriveOAuthState(nonce, cookie, fixtureSecret),
    { organizationId: actorOrg, userId: actorUser, profile: "workspace-read" }
  );
  assert.equal(cookie.includes(actorOrg), false);
  assert.equal(cookie.includes(actorUser), false);
  const parts = cookie.split(".");
  const text = parts[3];
  assert.ok(text);
  parts[3] = (text.startsWith("a") ? "b" : "a") + text.slice(1);
  for (const [state, value] of [
    [nonce, parts.join(".")],
    [nonce, "old.cleartext.state.cookie.tag"],
    ["A".repeat(43), cookie],
  ] as const) {
    assert.equal(
      await verifyGoogleDriveOAuthState(state, value, fixtureSecret),
      null
    );
  }
});

test("expires state server-side even with a surviving cookie", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const now = Date.UTC(2026, 11, 10, 12);
    vi.setSystemTime(now);
    const { cookie, nonce } = await createGoogleDriveOAuthState(
      actorOrg,
      actorUser,
      fixtureSecret
    );
    const expires = now + GOOGLE_OAUTH_STATE_TTL_SECONDS * 1000;
    vi.setSystemTime(expires - 1000);
    assert.ok(await verifyGoogleDriveOAuthState(nonce, cookie, fixtureSecret));
    vi.setSystemTime(expires);
    assert.equal(
      await verifyGoogleDriveOAuthState(nonce, cookie, fixtureSecret),
      null
    );
  } finally {
    vi.useRealTimers();
  }
});

test("ambiguous access never defaults to full consent", () => {
  const profile = (params: string) =>
    requestedGoogleConsent(new URLSearchParams(params));
  assert.equal(profile("access=read"), "workspace-read");
  assert.equal(profile("access=full"), "workspace");
  assert.equal(profile(""), "workspace");
  assert.equal(profile("access=read&access=full"), null);
  assert.equal(profile("access=readonly"), null);
  assert.equal(profile("product=calendar&access=read"), null);
});

test("empty and widened grants are rejected at callback and refresh", () => {
  const grant = {
    access_token: "fixture-access",
    refresh_token: "fixture-refresh",
    expires_in: 3600,
  };
  const allowed = GOOGLE_CONSENT_SCOPES["workspace-read"];
  const wider = `${GOOGLE_DRIVE_SCOPE} ${GOOGLE_GMAIL_SEND_SCOPE}`;
  for (const scope of [undefined, "", wider]) {
    assert.throws(() =>
      parseGoogleDriveTokens({ ...grant, scope }, undefined, allowed)
    );
    assert.throws(() => grantedGoogleScopes(scope, [GOOGLE_DRIVE_SCOPE]));
  }
  assert.equal(
    grantedGoogleScopes(GOOGLE_DRIVE_SCOPE, allowed),
    GOOGLE_DRIVE_SCOPE
  );
});
