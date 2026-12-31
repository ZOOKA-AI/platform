type DeploymentEnvironment = Record<string, string | undefined>;

function previewOrigin(
  value: string | undefined,
  project: "chatbot" | "zekr-ai"
) {
  if (!value) {
    return null;
  }
  const host = new RegExp(
    `^${project}-(?:git-[a-z0-9-]+|[a-z0-9]{9})-[a-z0-9][a-z0-9-]*\\.vercel\\.app$`
  );
  try {
    const url = new URL(value);
    return value === url.origin &&
      url.protocol === "https:" &&
      !url.port &&
      host.test(url.hostname)
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

export function getPlatformOrphansBinding(
  env: DeploymentEnvironment = process.env
) {
  if (env.VERCEL_ENV === "production") {
    return {
      portalOrigin: "https://quran.zekr.by.zooka-ai.com",
      platformOrigin: "https://zooka-ai.com",
    };
  }
  if (env.VERCEL_ENV !== "preview") {
    return null;
  }
  const portalOrigin = previewOrigin(
    env.ORPHANS_AGENT_PREVIEW_ZEKR_ORIGIN,
    "zekr-ai"
  );
  const platformOrigin = previewOrigin(
    env.ORPHANS_AGENT_PREVIEW_PLATFORM_ORIGIN,
    "chatbot"
  );
  if (
    !portalOrigin ||
    !platformOrigin ||
    ![env.VERCEL_URL, env.VERCEL_BRANCH_URL].includes(
      new URL(platformOrigin).host
    )
  ) {
    return null;
  }
  return { portalOrigin, platformOrigin };
}
