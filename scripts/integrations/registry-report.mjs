#!/usr/bin/env node
/**
 * Builds the central Integration Registry from the code that actually runs.
 *
 * Every number in docs/INTEGRATION_REGISTRY.md comes from parsing the real
 * modules, never from a hand-written list, so a provider cannot be invented and
 * a deleted one cannot linger. `--check` fails when the committed document is
 * stale, which is what keeps the registry honest in CI.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");

/** Provider rows declared for the settings page. */
export function readProviders() {
  const source = read("lib/integrations/providers.ts");
  const field = (chunk, name) =>
    chunk.match(new RegExp(`${name}:\\s*"([^"]*)"`))?.[1];
  const rows = [];
  // Entries are either one line or spread over several, so split on the entry
  // opening brace at two-space indent and read each block on its own.
  for (const chunk of source
    .replace(/^ {0,4}\{/gm, "\u0000{")
    .split("\u0000")
    .slice(1)) {
    const id = field(chunk, "id");
    const status = field(chunk, "status");
    if (!id || !status) {
      continue;
    }
    if (!/available|beta|coming_soon/.test(status)) {
      continue;
    }
    rows.push({
      id,
      name: field(chunk, "name") ?? id,
      nameAr: field(chunk, "nameAr") ?? "",
      category: field(chunk, "category") ?? "other",
      status,
      managed: /managed:\s*true/.test(chunk),
    });
  }
  return rows;
}

const idsIn = (path, pattern) => {
  const found = new Set();
  for (const match of read(path).matchAll(pattern)) {
    found.add(match[1]);
  }
  return found;
};

/** Connector specs that can verify a pasted credential and run actions. */
export function readConnectorIds() {
  return idsIn(
    "lib/integrations/connectors/registry.ts",
    /providerId:\s*"([a-z0-9_]+)"/g
  );
}

/** Ad-network connector specs. */
export function readAdConnectorIds() {
  return idsIn(
    "lib/integrations/connectors/ads-registry.ts",
    /providerId:\s*"([a-z0-9_]+)"/g
  );
}

/** Providers with a pasted-token connect path. */
export function readTokenProviderIds() {
  return idsIn("lib/integrations/token-providers.ts", /id:\s*"([a-z0-9_]+)"/g);
}

/** Providers with an OAuth client configured in code. */
export function readOAuthIds() {
  return idsIn("lib/integrations/oauth/config.ts", /id:\s*"([a-z0-9_]+)"/g);
}

/** Inventory of tool definitions. Staged tools are not available in the live chat registry. */
export const STAGED_TOOL_FILES = new Set(["scoped-services"]);

export function readToolCoverage() {
  const dir = join(ROOT, "lib/ai/tools");
  const files = readdirSync(dir).filter((file) => file.endsWith(".ts"));
  const coverage = new Map();
  for (const file of files) {
    const source = readFileSync(join(dir, file), "utf8");
    const tools = (source.match(/\btool\s*\(\s*\{/g) ?? []).length;
    const name = file.replace(/\.ts$/, "");
    coverage.set(name, tools);
  }
  return coverage;
}

const TOOL_HELPERS = new Map([
  ["exclusions", "Selects request tools and excludes unavailable actions."],
  ["focus", "Selects the tool families available to a turn."],
  [
    "orphans-workflow-authority",
    "Binds workflow authority to the isolated route.",
  ],
  [
    "scoped-contracts",
    "Defines the validated contracts for scoped service tools.",
  ],
  [
    "verified-partner-source",
    "Validates source material for partner workflows.",
  ],
  [
    "workflow-notification",
    "Validates enrolled workflow delivery and cost evidence.",
  ],
]);

// These registrations are shared by the two route factories, except for each
// route's document source. The integration test checks both live factories.
const SCOPED_TOOLS = [
  { name: "query_supabase_records", file: "account-records" },
  { name: "create_or_update_booking", file: "account-records" },
  {
    name: "search_knowledge_base",
    file: "knowledge-base-search",
    routes: ["/"],
  },
  {
    name: "retrieve_verified_sources",
    file: "verified-sources",
    routes: ["/orphansservice"],
  },
  { name: "present_structured_summary", file: "index" },
  {
    name: "list_approved_n8n_workflows",
    file: "workflow-automation",
    provider: "n8n",
  },
  {
    name: "trigger_n8n_workflow",
    file: "workflow-automation",
    provider: "n8n",
  },
  { name: "mcp_client", file: "workflow-automation" },
];

function readScopedTools() {
  const permissionSource = read("lib/agent/permissions.ts");
  return SCOPED_TOOLS.map((registration) => {
    const value = permissionSource.match(
      new RegExp(`^\\s+${registration.name}:\\s*"([A-Z]+)",`, "m")
    )?.[1];
    if (!value) {
      throw new Error(`Missing explicit permission for ${registration.name}`);
    }
    return {
      ...registration,
      routes: registration.routes ?? ["/", "/orphansservice"],
      action: value,
    };
  });
}

const TOOL_TO_PROVIDER = {
  "google-gmail": "gmail",
  "google-drive": "google_drive",
  "google-calendar": "google_calendar",
  "google-ads": "google_ads",
  github: "github",
  n8n: "n8n",
  instagram: "instagram",
  facebook: "meta",
  snapchat: "snapchat",
  linkedin: "linkedin",
  x: "x",
  "telegram-bot": "telegram_bot",
  "telegram-ads": "telegram_ads",
  connectors: "all",
  "integration-setup": "all",
};

export function buildRegistry() {
  const providers = readProviders();
  const connectors = readConnectorIds();
  const adConnectors = readAdConnectorIds();
  const tokenProviders = readTokenProviderIds();
  const oauth = readOAuthIds();
  const coverage = readToolCoverage();
  for (const name of TOOL_HELPERS.keys()) {
    if (coverage.get(name) !== 0) {
      throw new Error(`Tool helper declaration is stale: ${name}`);
    }
  }
  for (const [name, count] of coverage) {
    if (count === 0 && !TOOL_HELPERS.has(name)) {
      throw new Error(`Classify tool module ${name} as a helper`);
    }
  }
  const tools = new Map([...coverage].filter(([, count]) => count > 0));
  const scopedTools = readScopedTools();

  const rows = providers.map((provider) => {
    const paths = [];
    if (oauth.has(provider.id)) {
      paths.push("OAuth");
    }
    if (tokenProviders.has(provider.id)) {
      paths.push("token");
    }
    if (connectors.has(provider.id)) {
      paths.push("connector");
    }
    if (adConnectors.has(provider.id)) {
      paths.push("ads connector");
    }
    if (provider.managed) {
      paths.push("platform-managed");
    }

    const toolFiles = [...tools.entries()]
      .filter(([, count]) => count > 0)
      .map(([name]) => name)
      .filter((name) => TOOL_TO_PROVIDER[name] === provider.id);
    const toolCount = toolFiles.reduce(
      (total, name) => total + tools.get(name),
      0
    );
    const scopedToolFiles = scopedTools
      .filter((tool) => tool.provider === provider.id)
      .map((tool) => tool.file);

    return {
      ...provider,
      paths,
      tools: toolCount,
      toolFiles: [...new Set([...toolFiles, ...scopedToolFiles])],
    };
  });

  return {
    rows,
    connectors,
    adConnectors,
    tokenProviders,
    oauth,
    tools,
    helpers: TOOL_HELPERS,
    scopedTools,
  };
}

export function renderMarkdown(registry) {
  const { rows, connectors, adConnectors, tokenProviders, oauth, tools } =
    registry;
  const byCategory = new Map();
  const totalDefinitions = [...tools.values()].reduce((a, b) => a + b, 0);
  const stagedDefinitions = [...tools.entries()]
    .filter(([name]) => STAGED_TOOL_FILES.has(name))
    .reduce((sum, [, count]) => sum + count, 0);
  for (const row of rows) {
    if (!byCategory.has(row.category)) {
      byCategory.set(row.category, []);
    }
    byCategory.get(row.category).push(row);
  }

  const lines = [
    "# ZOOKA-AI Integration Registry",
    "",
    "Generated by `pnpm integrations:registry` from the modules that actually run.",
    "Do not edit by hand: `pnpm integrations:registry --check` fails when this file drifts.",
    "",
    `- Providers declared: **${rows.length}**`,
    `- Connector specs with a verify call: **${connectors.size}**`,
    `- Ad-network connector specs: **${adConnectors.size}**`,
    `- Pasted-token connect paths: **${tokenProviders.size}**`,
    `- OAuth clients configured: **${oauth.size}**`,
    `- Chat tool definitions: **${totalDefinitions}** in **${tools.size}** files`,
    `- Staged tool definitions (not registered in the chat route): **${stagedDefinitions}**`,
    `- Non-staged tool definitions: **${totalDefinitions - stagedDefinitions}** (availability remains subject to auth and entitlements)`,
    "",
    "## Providers",
    "",
    "| id | name | category | status | connect path | agent tools |",
    "| --- | --- | --- | --- | --- | --- |",
  ];

  for (const [category, list] of [...byCategory.entries()].sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    for (const row of list.sort((a, b) => a.id.localeCompare(b.id))) {
      lines.push(
        `| \`${row.id}\` | ${row.name} | ${category} | ${row.status} | ${row.paths.join(", ") || "—"} | ${row.tools} |`
      );
    }
  }

  const withoutPath = rows.filter((row) => row.paths.length === 0);
  lines.push(
    "",
    "## Declared without a connect path",
    "",
    withoutPath.length === 0
      ? "None."
      : withoutPath.map((row) => `- \`${row.id}\` (${row.status})`).join("\n"),
    "",
    "## Agent tool files",
    "",
    "| file | tools | registration |",
    "| --- | --- | --- |",
    ...[...tools.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(
        ([name, count]) =>
          `| \`${name}\` | ${count} | ${count === 0 ? "helper" : STAGED_TOOL_FILES.has(name) ? "staged" : "non-staged"} |`
      ),
    ""
  );

  return lines.join("\n");
}

const isMain =
  process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain) {
  const registry = buildRegistry();
  const markdown = renderMarkdown(registry);
  const target = join(ROOT, "docs/INTEGRATION_REGISTRY.md");
  if (process.argv.includes("--check")) {
    let current = "";
    try {
      current = readFileSync(target, "utf8");
    } catch {
      current = "";
    }
    if (current !== markdown) {
      console.error(
        "docs/INTEGRATION_REGISTRY.md is stale. Run: pnpm integrations:registry"
      );
      process.exit(1);
    }
    console.log(`registry up to date: ${registry.rows.length} providers`);
  } else {
    writeFileSync(target, markdown);
    console.log(
      `wrote docs/INTEGRATION_REGISTRY.md: ${registry.rows.length} providers, ${registry.connectors.size} connectors, ${registry.adConnectors.size} ad connectors`
    );
  }
}
