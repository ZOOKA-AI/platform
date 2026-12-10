import assert from "node:assert/strict";
import { test, vi } from "vitest";
import {
  createGoogleDriveOAuthState,
  GOOGLE_OAUTH_STATE_TTL_SECONDS,
  verifyGoogleDriveOAuthState,
} from "@/lib/integrations/google-drive/oauth-state";
import { getGoogleDriveCallbackFeedback } from "@/lib/integrations/google-drive/callback-feedback";
import { isRevokedGoogleDriveGrant } from "@/lib/integrations/google-drive/token-response";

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
    GOOGLE_DRIVE_SCOPE,
    GOOGLE_GMAIL_SCOPE,
    GOOGLE_GMAIL_SEND_SCOPE,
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

test("the authenticated state protects the consent profile and both actor IDs", async () => {
  const { cookie, nonce } = await createGoogleDriveOAuthState(
    actorOrg,
    actorUser,
    fixtureSecret,
    "gmail-read"
  );
  assert.deepEqual(await verifyGoogleDriveOAuthState(nonce, cookie, fixtureSecret), {
    organizationId: actorOrg,
    userId: actorUser,
    profile: "gmail-read",
  });
  assert.equal(cookie.includes(actorOrg), false);
  assert.equal(cookie.includes(actorUser), false);
  assert.equal(cookie.includes("gmail-read"), false);
  const parts = cookie.split(".");
  const ciphertext = parts[3];
  assert.ok(ciphertext);
  parts[3] = (ciphertext.startsWith("a") ? "b" : "a") + ciphertext.slice(1);
  assert.equal(await verifyGoogleDriveOAuthState(nonce, parts.join("."), fixtureSecret), null);
  assert.equal(await verifyGoogleDriveOAuthState(nonce, cookie, "different-fixture"), null);
  assert.equal(await verifyGoogleDriveOAuthState("A".repeat(43), cookie, fixtureSecret), null);
  assert.equal(await verifyGoogleDriveOAuthState(nonce, "old.cleartext.state.cookie.tag", fixtureSecret), null);
});

test("expires the state server-side even if the browser sends its cookie", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const created = new Date("2026-12-10T12:00:00Z");
    vi.setSystemTime(created);
    const { cookie, nonce } = await createGoogleDriveOAuthState(
      actorOrg,
      actorUser,
      fixtureSecret
    );
    vi.setSystemTime(created.getTime() + (GOOGLE_OAUTH_STATE_TTL_SECONDS - 1) * 1000);
    assert.ok(await verifyGoogleDriveOAuthState(nonce, cookie, fixtureSecret));
    vi.setSystemTime(created.getTime() + GOOGLE_OAUTH_STATE_TTL_SECONDS * 1000);
    assert.equal(await verifyGoogleDriveOAuthState(nonce, cookie, fixtureSecret), null);
  } finally {
    vi.useRealTimers();
  }
});
