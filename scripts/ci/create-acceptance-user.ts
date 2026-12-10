/**
 * CI only: creates a throwaway workspace user in the gate's own Postgres service
 * so the navigation acceptance suite can sign in. The password is generated per
 * run by the workflow, masked in logs, and the database is destroyed with the
 * job. It never touches Preview or Production and needs no repository secret.
 */
import { createUser } from "@/lib/db/queries";

const email = process.env.ZOOKA_TEST_USER_EMAIL;
const password = process.env.ZOOKA_TEST_USER_PASSWORD;
if (!email || !password) {
  console.error(
    "ZOOKA_TEST_USER_EMAIL/PASSWORD must be set by the workflow step"
  );
  process.exit(1);
}
if (!/127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing: this script only runs against the CI database");
  process.exit(1);
}
// Optional second, unrelated user for the tenant-isolation suite.
const second =
  process.env.ZOOKA_TEST_USER2_EMAIL && process.env.ZOOKA_TEST_USER2_PASSWORD
    ? {
        email: process.env.ZOOKA_TEST_USER2_EMAIL,
        password: process.env.ZOOKA_TEST_USER2_PASSWORD,
      }
    : null;

createUser(email, password)
  .then(() => (second ? createUser(second.email, second.password) : undefined))
  .then(() => {
    console.log(
      `acceptance user${second ? "s" : ""} created in the CI database`
    );
    process.exit(0);
  })
  .catch((error: unknown) => {
    console.error(
      "could not create the acceptance user:",
      error instanceof Error ? error.message : String(error)
    );
    process.exit(1);
  });
