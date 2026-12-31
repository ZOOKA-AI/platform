import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectorActorPhase } from "../support/connector-actor";

const m = vi.hoisted(() => ({
  tokens: vi.fn(),
  n8n: vi.fn(),
  usage: vi.fn(),
  save: vi.fn(),
  audit: vi.fn(),
  record: vi.fn(),
  transport: vi.fn(),
  resolve: vi.fn(),
}));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: async () => ({
    organizationId: "workspace-a",
    role: "owner",
    user: { id: "user-a", type: "regular" },
  }),
}));
vi.mock("@/lib/integrations/n8n/store", () => ({ getN8nCredentials: m.n8n }));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: async () => ({
    isPaid: false,
    canConnectIntegrations: true,
    canUseAgentMode: false,
  }),
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_actor: unknown, work: () => Promise<unknown>) =>
    work(),
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/integrations/catalog", () => ({
  getIntegrationTokens: m.tokens,
  getIntegrationTokenBundle: async (...args: unknown[]) => {
    const tokens = await m.tokens(...args);
    return tokens
      ? {
          tokens,
          connectionId: "synthetic-connection",
          encryptedTokens: "synthetic-ciphertext",
        }
      : null;
  },
  getIntegrationUsage: m.usage,
  saveIntegrationConnection: m.save,
  appendAudit: m.audit,
  recordIntegrationUsage: m.record,
  markConnectionError: vi.fn(),
  listWorkspaceIntegrations: vi.fn(),
}));
vi.mock("@/lib/studio/outbound-guard", async (original) => {
  const actual = await original<typeof import("@/lib/studio/outbound-guard")>();
  return {
    ...actual,
    guardedFetch: (
      url: string,
      init?: RequestInit,
      options?: Parameters<typeof actual.guardedFetch>[2]
    ) =>
      actual.guardedFetch(url, init, {
        ...options,
        resolve: m.resolve,
        fetchImpl: m.transport,
      }),
  };
});

import { POST as connect } from "@/app/api/integrations/[provider]/token/route";
import {
  runConnectorOperation as executeAsActor,
  verifyConnectorConnection as verifyAsActor,
} from "@/lib/integrations/connectors/execute";

const runConnectorOperation = (input: Parameters<typeof executeAsActor>[0]) =>
  executeAsActor({
    ...input,
    runDb:
      input.runDb ??
      connectorActorPhase(input.workspaceId, input.userId ?? "synthetic-user"),
  });
const verifyConnectorConnection = (
  input: Parameters<typeof verifyAsActor>[0]
) =>
  verifyAsActor({
    ...input,
    runDb:
      input.runDb ??
      connectorActorPhase(input.workspaceId, input.userId ?? "synthetic-user"),
  });

import { probeIntegration as probeAsActor } from "@/lib/integrations/connectors/probe";

const probeIntegration = (input: Parameters<typeof probeAsActor>[0]) =>
  probeAsActor({
    ...input,
    runDb:
      input.runDb ??
      connectorActorPhase(input.workspaceId, input.userId ?? "synthetic-user"),
  });

import { createN8nTools } from "@/lib/ai/tools/n8n";
import { getConnectorSpec } from "@/lib/integrations/connectors/registry";
import { buildN8nAdminOverview } from "@/lib/integrations/n8n/admin-overview";
import { validateN8nCredentials } from "@/lib/integrations/n8n/server";
import {
  getTelegramBot,
  getTelegramChat,
  sendTelegramMessage,
} from "@/lib/integrations/telegram-bot/api";
import { parseTelegramBotToken } from "@/lib/integrations/telegram-bot/token";

const botToken = "123456:synthetic_bot_credential";
const tokenRequest = (provider: string, token: string) =>
  connect(
    new Request(`https://preview.example/api/integrations/${provider}/token`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-displayed-organization-id": "workspace-a",
      },
      body: JSON.stringify({ token }),
    }),
    { params: Promise.resolve({ provider }) }
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected unguarded transport in boundary test");
    })
  );
  m.resolve.mockResolvedValue(["93.184.216.34"]);
  m.usage.mockResolvedValue(0);
  m.transport.mockImplementation(async (raw) => {
    const url = new URL(String(raw));
    if (url.hostname === "api.telegram.org") {
      return Response.json({
        ok: true,
        result: { id: 123_456, is_bot: true, username: "synthetic_bot" },
      });
    }
    return Response.json({
      data: {
        shop: { name: "Synthetic shop", myshopifyDomain: "demo.myshopify.com" },
        products: { nodes: [] },
      },
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("public connector credentials cannot choose an API action or network host", () => {
  it.each([
    "127.0.0.1?synthetic_action=1#",
    "store.myshopify.com.attacker.invalid",
    "store.myshopify.com@attacker.invalid",
    "store.myshopify.com/path?synthetic_action=1#",
    "store.myshopify.com:8443",
    "store.myshopify.com%2fattacker.invalid",
  ])(
    "rejects malformed Shopify identity before validation or reading: %s",
    async (host) => {
      const raw = `synthetic-credential|${host}`;
      const spec = getConnectorSpec("shopify");
      assert.ok(spec);
      expect(() => spec.parse(raw)).toThrow("Invalid Shopify store domain");
      m.tokens.mockResolvedValue({ accessToken: raw });
      expect(
        await runConnectorOperation({
          workspaceId: "workspace-a",
          providerId: "shopify",
          operationId: "list_products",
        })
      ).toMatchObject({ ok: false, code: "invalid_credentials" });
      expect(
        await verifyConnectorConnection({
          workspaceId: "workspace-a",
          providerId: "shopify",
        })
      ).toMatchObject({ ok: false, code: "invalid_credentials" });
      expect((await tokenRequest("shopify", raw)).status).toBe(400);
      expect(m.resolve).not.toHaveBeenCalled();
      expect(m.transport).not.toHaveBeenCalled();
      expect(m.save).not.toHaveBeenCalled();
      expect(m.record).not.toHaveBeenCalled();
    }
  );

  it("keeps valid Shopify root URLs on the fixed read endpoint with pinned transport", async () => {
    m.tokens.mockResolvedValue({
      accessToken: "synthetic-credential|https://Demo.myshopify.com/",
    });
    expect(
      await runConnectorOperation({
        workspaceId: "workspace-a",
        providerId: "shopify",
        operationId: "list_products",
      })
    ).toMatchObject({ ok: true, count: 0 });
    expect(m.transport).toHaveBeenCalledWith(
      "https://demo.myshopify.com/admin/api/2026-07/graphql.json",
      expect.objectContaining({
        method: "POST",
        redirect: "manual",
        body: expect.stringContaining("query ZookaProducts"),
        dispatcher: expect.anything(),
      })
    );
  });

  it.each(["read", "verify", "connect"])(
    "blocks a private resolved Shopify host in %s even with the self-hosted opt-in",
    async (action) => {
      vi.stubEnv("COMFYUI_ALLOW_PRIVATE_NETWORK", "1");
      m.resolve.mockResolvedValue(["127.0.0.1"]);
      const raw = "synthetic-credential|demo.myshopify.com";
      m.tokens.mockResolvedValue({ accessToken: raw });
      if (action === "connect") {
        expect((await tokenRequest("shopify", raw)).status).toBe(502);
      } else {
        const result =
          action === "read"
            ? await runConnectorOperation({
                workspaceId: "workspace-a",
                providerId: "shopify",
                operationId: "list_products",
              })
            : await verifyConnectorConnection({
                workspaceId: "workspace-a",
                providerId: "shopify",
              });
        expect(result).toMatchObject({ ok: false, code: "network_error" });
      }
      expect(m.transport).not.toHaveBeenCalled();
      expect(m.save).not.toHaveBeenCalled();
    }
  );

  it("does not follow a provider redirect into a private network", async () => {
    m.tokens.mockResolvedValue({
      accessToken: "synthetic-credential|demo.myshopify.com",
    });
    m.resolve.mockImplementation(async (host) =>
      host === "demo.myshopify.com" ? ["93.184.216.34"] : ["127.0.0.1"]
    );
    m.transport.mockResolvedValue(
      Response.redirect("https://127.0.0.1/synthetic", 302)
    );
    expect(
      await runConnectorOperation({
        workspaceId: "workspace-a",
        providerId: "shopify",
        operationId: "list_products",
      })
    ).toMatchObject({ ok: false, code: "network_error" });
    expect(m.transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    `${botToken}/sendMessage?chat_id=synthetic&text=fixture#`,
    `${botToken}?method=sendMessage#`,
    `${botToken}%2FsendMessage`,
    `${botToken}\\sendMessage`,
    `${botToken}#ignored`,
  ])(
    "rejects a Telegram token endpoint override across connect, probe, read and write: %s",
    async (raw) => {
      expect(() => parseTelegramBotToken(raw)).toThrow("Invalid Telegram");
      m.tokens.mockResolvedValue({ accessToken: raw });
      expect((await tokenRequest("telegram_bot", raw)).status).toBe(400);
      expect(
        await probeIntegration({
          workspaceId: "workspace-a",
          providerId: "telegram_bot",
        })
      ).toMatchObject({ ok: false, code: "invalid_credentials" });
      expect(
        await getTelegramBot("workspace-a", connectorActorPhase("workspace-a"))
      ).toMatchObject({ ok: false });
      expect(
        await getTelegramChat(
          "workspace-a",
          "synthetic-chat",
          connectorActorPhase("workspace-a")
        )
      ).toMatchObject({ ok: false });
      expect(
        await sendTelegramMessage(
          "workspace-a",
          "synthetic-chat",
          "fixture",
          connectorActorPhase("workspace-a")
        )
      ).toMatchObject({ ok: false });
      expect(m.resolve).not.toHaveBeenCalled();
      expect(m.transport).not.toHaveBeenCalled();
      expect(m.save).not.toHaveBeenCalled();
    }
  );

  it("validates the actual Telegram bot identity and preserves fixed read methods", async () => {
    m.tokens.mockResolvedValue({ accessToken: botToken });
    expect((await tokenRequest("telegram_bot", botToken)).status).toBe(200);
    expect(m.save).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "workspace-a",
        providerId: "telegram_bot",
        connectedBy: "user-a",
      })
    );
    m.transport.mockClear();
    expect(
      await getTelegramBot("workspace-a", connectorActorPhase("workspace-a"))
    ).toMatchObject({ ok: true });
    expect(
      m.transport.mock.calls.map(([url]) => new URL(String(url)).pathname)
    ).toEqual([`/bot${botToken}/getMe`, `/bot${botToken}/getWebhookInfo`]);
    expect(
      m.transport.mock.calls.every(([, init]) => init.method === "GET")
    ).toBe(true);
  });

  it("guards the token-probe fallback without a public-to-private exception", async () => {
    vi.stubEnv("COMFYUI_ALLOW_PRIVATE_NETWORK", "1");
    m.tokens.mockResolvedValue({ accessToken: botToken });
    m.resolve.mockResolvedValue(["127.0.0.1"]);
    expect(
      await probeIntegration({
        workspaceId: "workspace-a",
        providerId: "telegram_bot",
      })
    ).toMatchObject({ ok: false, code: "network_error" });
    expect(m.transport).not.toHaveBeenCalled();
  });

  it("preserves the explicit Telegram write as a fixed POST endpoint", async () => {
    m.tokens.mockResolvedValue({ accessToken: botToken });
    m.transport.mockResolvedValue(
      Response.json({ ok: true, result: { message_id: 42 } })
    );
    expect(
      await sendTelegramMessage(
        "workspace-a",
        "synthetic-chat",
        "نص تجريبي",
        connectorActorPhase("workspace-a")
      )
    ).toMatchObject({ ok: true, data: { messageId: 42, delivered: true } });
    expect(m.transport).toHaveBeenCalledWith(
      `https://api.telegram.org/bot${botToken}/sendMessage`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          chat_id: "synthetic-chat",
          text: "نص تجريبي",
          disable_web_page_preview: true,
        }),
      })
    );
  });

  it("refuses a Telegram200 response that is not a bot identity", async () => {
    m.transport.mockResolvedValue(
      Response.json({ ok: true, result: { message_id: 1 } })
    );
    expect((await tokenRequest("telegram_bot", botToken)).status).toBe(400);
    expect(m.save).not.toHaveBeenCalled();
  });

  it.each([
    {
      providerId: "whatsapp",
      operationId: "phone_number",
      raw: "synthetic-credential|me?method=delete#",
    },
    {
      providerId: "meta_ads",
      operationId: "list_campaigns",
      raw: "synthetic-credential|act_123?method=delete#",
    },
    {
      providerId: "airtable",
      operationId: "list_records",
      raw: "synthetic-credential|appDemo|../metadata?method=delete#",
    },
  ])(
    "refuses $providerId identifier injection without a provider request",
    async ({ providerId, operationId, raw }) => {
      m.tokens.mockResolvedValue({ accessToken: raw });
      const result = await runConnectorOperation({
        workspaceId: "workspace-a",
        providerId,
        operationId,
      });
      expect(result).toMatchObject({ ok: false, code: "invalid_credentials" });
      expect(m.transport).not.toHaveBeenCalled();
    }
  );
  it.each(["validate", "read"])(
    "keeps personal n8n %s outside private networks even when the image engine opts in",
    async (operation) => {
      vi.stubEnv("COMFYUI_ALLOW_PRIVATE_NETWORK", "true");
      m.resolve.mockResolvedValue(["127.0.0.1"]);
      m.n8n.mockResolvedValue({
        baseUrl: "https://synthetic-n8n.example.invalid",
        apiKey: "synthetic-n8n-key",
      });
      if (operation === "validate") {
        expect(
          await validateN8nCredentials(
            "https://synthetic-n8n.example.invalid",
            "synthetic-n8n-key"
          )
        ).toMatchObject({ ok: false });
      } else {
        expect(
          await buildN8nAdminOverview(
            "workspace-a",
            undefined,
            connectorActorPhase("workspace-a")
          )
        ).toMatchObject({ probeError: "blocked_destination" });
      }
      expect(m.transport).not.toHaveBeenCalled();
    }
  );

  it("exposes listing without the retired arbitrary webhook tool", () => {
    expect(
      Object.keys(createN8nTools("workspace-a", "synthetic-user"))
    ).toEqual(["listN8nWorkflows"]);
  });
});

describe("Shopify bare store names", () => {
  it("still accepts a bare store name as its myshopify host", () => {
    const spec = getConnectorSpec("shopify");
    assert.ok(spec);
    expect(spec.parse("synthetic-credential|MyStore")).toMatchObject({
      shop: "mystore.myshopify.com",
    });
    expect(() => spec.parse("synthetic-credential|mystore/admin")).toThrow(
      "Invalid Shopify store domain"
    );
  });
});

it("wrong or missing displayed workspace refuses credential save before any provider request or persistence", async () => {
  for (const displayed of [undefined, "workspace-b"]) {
    const headers = new Headers({ "content-type": "application/json" });
    if (displayed) {
      headers.set("x-displayed-organization-id", displayed);
    }
    const result = await connect(
      new Request(
        "https://preview.example/api/integrations/telegram_bot/token",
        { method: "POST", headers, body: JSON.stringify({ token: botToken }) }
      ),
      { params: Promise.resolve({ provider: "telegram_bot" }) }
    );
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({
      error: "workspace_selection_changed",
    });
  }
  expect(m.transport).not.toHaveBeenCalled();
  expect(m.save).not.toHaveBeenCalled();
});

it("non-string credential values refuse without calling or saving a provider credential", async () => {
  const response = await connect(
    new Request("https://preview.example/api/integrations/telegram_bot/token", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-displayed-organization-id": "workspace-a",
      },
      body: JSON.stringify({ token: 123 }),
    }),
    { params: Promise.resolve({ provider: "telegram_bot" }) }
  );
  expect(response.status).toBe(400);
  expect(m.transport).not.toHaveBeenCalled();
  expect(m.save).not.toHaveBeenCalled();
});
