import "server-only";
import { createHash } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { z } from "zod";
import { loadSite, replaceSite } from "@/lib/db/projects";
import { integrationDbPhases } from "@/lib/integrations/db-phase";
import { getOAuthAccessToken } from "@/lib/integrations/oauth/store";
import { guardedFetch } from "@/lib/studio/outbound-guard";
import { normalizeDomain } from "./registrar";

const html = z.string().trim().min(1).max(300_000);
const version = z.number().int().nonnegative();
export const siteCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("OPEN") }).strict(),
  z.object({ action: z.literal("PREFLIGHT") }).strict(),
  z.object({ action: z.literal("SAVE"), html, version }).strict(),
  z.object({ action: z.enum(["DEPLOY", "ROUTE", "VERIFY"]), version }).strict(),
]);
const stateSchema = z
  .object({
    version,
    history: z.array(html).max(5),
    project: z
      .string()
      .regex(/^prj_[\w-]+$/)
      .optional(),
    deployment: z
      .string()
      .regex(/^dpl_[\w-]+$/)
      .optional(),
    revision: z.string().uuid().optional(),
    url: z
      .string()
      .regex(/^[a-z0-9-]+\.vercel\.app$/)
      .optional(),
    pending: z.boolean().optional(),
  })
  .strict();

async function vercel(token: string, path: string, body?: object) {
  const r = await guardedFetch(
    `https://api.vercel.com${path}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    },
    { maxHops: 0 }
  );
  if (!r.ok) {
    throw new Error("Hosting provider did not confirm");
  }
  return (await r.json()) as Record<string, unknown>;
}
async function checkHttps(host: string, revision: string) {
  const r = await guardedFetch(
    `https://${host}/zooka-release.txt`,
    { cache: "no-store", signal: AbortSignal.timeout(8000) },
    { maxHops: 0, env: { ...process.env, COMFYUI_ALLOW_PRIVATE_NETWORK: "0" } }
  );
  return r.status === 200 && (await r.text()) === revision;
}

export async function hostSite(
  org: string,
  userId: string,
  id: string,
  command: z.infer<typeof siteCommand>
) {
  const reply = (code: string, status = 200, extra: object = {}) =>
    Response.json(
      { code, ...extra },
      { status, headers: { "Cache-Control": "private, no-store" } }
    );
  const row = await loadSite(org, id);
  if (!row) {
    return reply("SITE_NOT_FOUND", 404);
  }
  const state = stateSchema.parse(row.state ?? { version: 0, history: [] });
  const domain = row.customDomain && normalizeDomain(row.customDomain);
  if (command.action === "OPEN") {
    return reply("OPEN", 200, { state, domain });
  }
  if (
    (command.action !== "PREFLIGHT" && command.version !== state.version) ||
    state.pending
  ) {
    return reply("RELOAD_OR_RECONCILE", 409);
  }
  const save = async (next: typeof state) => {
    const previous = state.version;
    const updated = stateSchema.parse({ ...next, version: previous + 1 });
    if (!(await replaceSite(org, id, previous, updated))) {
      return false;
    }
    Object.assign(state, updated);
    return true;
  };
  if (command.action === "SAVE") {
    if (
      !(await save({
        ...state,
        history: [command.html, ...state.history].slice(0, 5),
      }))
    ) {
      return reply("CONFLICT", 409);
    }
    return reply("SAVED", 200, { state, domain });
  }
  if (!state.history.length) {
    return reply("SAVE_FIRST", 409);
  }
  const runDb = integrationDbPhases({ organizationId: org, userId });
  const token = await runDb(() => getOAuthAccessToken(org, "vercel", userId));
  if (!token) {
    return reply("CONNECT_VERCEL", 409);
  }
  try {
    if (command.action === "PREFLIGHT") {
      if (domain) {
        return reply("SITE_CONFLICT", 409);
      }
      const account = await vercel(token, "/v2/user");
      if (!account.user) {
        return reply("CONNECT_VERCEL", 409);
      }
      return reply("PREPARED", 200, { version: state.version });
    }
    if (command.action === "DEPLOY") {
      // Claim before the first POST. If its outcome is ambiguous, do not replay.
      if (!(await save({ ...state, pending: true }))) {
        return reply("CONFLICT", 409);
      }
      const name = `zsite-${id}`;
      let project = state.project;
      if (!project) {
        const created = await vercel(token, "/v11/projects", {
          name,
          framework: null,
        });
        project = z
          .string()
          .regex(/^prj_[\w-]+$/)
          .parse(created.id);
        if (!(await save({ ...state, project }))) {
          return reply("CONFLICT", 409);
        }
      }
      const revision = crypto.randomUUID();
      const deployment = await vercel(token, "/v13/deployments", {
        name,
        project,
        target: "production",
        projectSettings: { framework: null },
        files: [
          { file: "index.html", data: state.history[0] },
          { file: "zooka-release.txt", data: revision },
        ],
      });
      if (deployment.projectId !== project) {
        throw new Error("Wrong project");
      }
      const next = stateSchema.parse({
        ...state,
        revision,
        deployment: z.string().parse(deployment.id),
        url: z.string().parse(deployment.url),
        pending: false,
      });
      if (!(await save(next))) {
        return reply("CONFLICT", 409);
      }
      return reply("SUBMITTED", 200, { state, domain });
    }
    if (!state.project || !state.deployment || !state.revision || !state.url) {
      return reply("DEPLOY_FIRST", 409);
    }
    const info = await vercel(token, `/v13/deployments/${state.deployment}`);
    if (
      info.projectId !== state.project ||
      info.id !== state.deployment ||
      info.url !== state.url ||
      info.readyState !== "READY"
    ) {
      return reply("NOT_READY", 409);
    }
    if (command.action === "ROUTE") {
      if (
        !domain ||
        domain === "zooka-ai.com" ||
        domain.endsWith(".zooka-ai.com")
      ) {
        return reply("LINK_FIRST", 409);
      }
      const proof = createHash("sha256")
        .update(JSON.stringify([org, id, domain]))
        .digest("hex");
      const records = await resolveTxt(`_zooka.${domain}`);
      if (!records.some((parts) => parts.join("") === `zooka-site=${proof}`)) {
        return reply("DNS_PENDING", 409);
      }
      const bound = await vercel(
        token,
        `/v10/projects/${state.project}/domains`,
        { name: domain }
      );
      if (bound.name !== domain) {
        return reply("DOMAIN_PENDING", 409);
      }
      return reply(
        bound.verified === true ? "TLS_PENDING" : "DOMAIN_PENDING",
        200,
        { state, domain }
      );
    }
    const host = domain || state.url;
    if (!(await checkHttps(host, state.revision))) {
      return reply("TLS_PENDING", 409);
    }
    return reply("ONLINE", 200, {
      state,
      domain,
      verifiedUrl: `https://${host}`,
    });
  } catch {
    return reply(
      state.pending ? "RELOAD_OR_RECONCILE" : "PROVIDER_UNCONFIRMED",
      502
    );
  }
}
