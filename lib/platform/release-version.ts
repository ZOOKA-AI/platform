import "server-only";

/** Only explicitly public deployment identifiers belong in the browser. */
export function releaseVersion(): string | null {
  const version =
    process.env.VERCEL_DEPLOYMENT_ID?.trim() ||
    process.env.VERCEL_GIT_COMMIT_SHA?.trim() ||
    process.env.ZOOKA_RELEASE_VERSION?.trim();
  return version && /^[a-zA-Z0-9._-]{1,100}$/.test(version) ? version : null;
}
