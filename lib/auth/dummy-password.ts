import "server-only";
import { generateDummyPassword } from "@/lib/db/utils";

/**
 * A bcrypt hash compared against when the account does not exist, so a login for
 * an unknown address takes as long as one for a real account.
 *
 * Server-only on purpose: it used to live in lib/constants, which client
 * components import (guestRegex). Generating it there ran node:crypto in the
 * browser bundle and crashed every signed-in page ("Unknown encoding: base64url").
 */
export const DUMMY_PASSWORD = generateDummyPassword();
