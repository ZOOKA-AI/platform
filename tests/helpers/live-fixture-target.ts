import type postgres from "postgres";

const loopback = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** Never use these reset-heavy suites against hosted QA or production. */
function parseFixtureUrl(raw: string | undefined, name: string): URL {
  let url: URL;
  try {
    url = new URL(raw ?? "");
  } catch {
    throw new Error("Live fixture requires an explicit local database URL");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !loopback.has(url.hostname) ||
    url.pathname !== `/${name}` ||
    !url.username ||
    !url.port ||
    url.hash ||
    [...url.searchParams].some(
      ([key, value]) => key !== "sslmode" || value !== "disable"
    )
  ) {
    throw new Error("Live fixture is not an isolated local database");
  }
  return url;
}

export function requireLiveFixtureConfiguration(
  env: Readonly<Record<string, string | undefined>>,
  kind: "e2e" | "worker"
) {
  const name = env.ZOOKA_LIVE_DB_NAME ?? "";
  if (
    env.ZOOKA_LIVE_DISPOSABLE !== "1" ||
    !/^zooka_live_[a-z0-9_]{1,40}$/.test(name)
  ) {
    throw new Error("Live fixture requires a dedicated disposable database");
  }
  const admin = parseFixtureUrl(env.ZOOKA_TEST_PG_ADMIN, name);
  const runtime = parseFixtureUrl(env.ZOOKA_TEST_PG_RUNTIME, name);
  if (
    admin.hostname !== runtime.hostname ||
    admin.port !== runtime.port ||
    admin.username === runtime.username
  ) {
    throw new Error(
      "Live fixture admin and runtime must be distinct roles on one target"
    );
  }
  const repo = env.LIVE_GITHUB_REPO ?? "";
  if (
    !/^ZOOKA-AI\/(platform|chatbot)$/i.test(repo) ||
    !(kind === "e2e" ? env.LIVE_GITHUB_TOKEN : env.WORKER_GITHUB_TOKEN)
  ) {
    throw new Error(
      "Live fixture requires a scoped repository and dedicated credential"
    );
  }
  if (
    kind === "e2e" &&
    (!env.LIVE_VERCEL_TOKEN ||
      !/^prj_[A-Za-z0-9]+$/.test(env.LIVE_VERCEL_PROJECT_ID ?? ""))
  ) {
    throw new Error(
      "Live fixture requires an explicit QA-authorized Vercel project and credential"
    );
  }
  return { name, repo };
}

export async function assertLiveFixtureTarget(sql: postgres.Sql, name: string) {
  const [target] = await sql<{ name: string; address: string | null }[]>`
    select current_database() as name, host(inet_server_addr()) as address
  `;
  if (
    target?.name !== name ||
    !target.address ||
    !loopback.has(target.address)
  ) {
    throw new Error(
      "Connected database is not the declared disposable local live fixture"
    );
  }
}
