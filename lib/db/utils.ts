import { randomBytes } from "node:crypto";
import { genSaltSync, hashSync } from "bcrypt-ts";

export function generateHashedPassword(password: string) {
  const salt = genSaltSync(10);
  const hash = hashSync(password, salt);

  return hash;
}

// The value is thrown away: this exists so a login for an unknown address still
// runs a bcrypt comparison and cannot be told apart by timing. It comes from the
// CSPRNG anyway, so nothing about it is guessable (CodeQL js/insecure-randomness).
export function generateDummyPassword() {
  const password = randomBytes(24).toString("base64url");
  const hashedPassword = generateHashedPassword(password);

  return hashedPassword;
}
