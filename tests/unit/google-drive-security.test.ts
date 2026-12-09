import assert from "node:assert/strict";
import { test } from "vitest";
import {
  createGoogleDriveOAuthState,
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

test("the Google consent profile is signed together with both actor IDs and the nonce", () => {
  const org = "10000000-0000-4000-8000-000000000001";
  const user = "20000000-0000-4000-8000-000000000001";
  const { cookie, nonce } = createGoogleDriveOAuthState(
    org,
    user,
    "synthetic-state",
    "gmail-read"
  );
  assert.equal(
    verifyGoogleDriveOAuthState(nonce, cookie, "synthetic-state")?.profile,
    "gmail-read"
  );
  assert.equal(
    verifyGoogleDriveOAuthState(
      nonce,
      cookie.replace(".gmail-read.", ".gmail."),
      "synthetic-state"
    ),
    null
  );
});
