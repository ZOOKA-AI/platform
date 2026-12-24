// Production details never go to GitHub.
//
// The repository is public, so a workflow log, a run summary or an issue comment is readable by
// anyone. Owner decision (2026-12-12): GitHub shows success or failure and counts only, never
// table, file, index or role names, row counts or any data. The details are for platform admins,
// on the server.
//
// Inside GitHub Actions this is always on and there is deliberately no switch to turn it off.
export const PUBLIC_OUTPUT = process.env.GITHUB_ACTIONS === "true";

/** Where the details are: locally, with production access, which only admins hold. */
export const DETAILS_HINT =
  "Details: run the same script locally with production access (platform admins only).";

if (PUBLIC_OUTPUT) {
  // Node's default report of an uncaught error prints the error's own fields, which for a driver
  // error can include the connection string or table names. Replace it with one generic line.
  const fail = () => {
    console.error("Failed: details withheld from the public log.");
    process.exit(1);
  };
  process.on("uncaughtException", fail);
  process.on("unhandledRejection", fail);
}

/** A database error reduced to its SQLSTATE: the message can name tables or roles. */
export function publicError(error) {
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "";
  return /^[0-9A-Z]{5}$/.test(code)
    ? `SQLSTATE ${code}`
    : "error (details withheld from the public log)";
}
