// Private operator stdin contains one opaque key. The exit status and fixed
// messages are safe to record without retaining that key or driver details.
import { readFileSync } from "node:fs";
import { reconcileUndeliveredReminder } from "../../../lib/ops/approval-alert-store";

async function main() {
  if (process.argv.length !== 3 || process.argv[2] !== "--senders-drained") {
    throw new Error("drain_senders_first");
  }
  await reconcileUndeliveredReminder(readFileSync(0, "utf8").trim());
  console.log("approval_reminder_retirement_confirmed");
}

main().catch(() => {
  console.error("approval_reminder_retirement_refused");
  process.exitCode = 1;
});
