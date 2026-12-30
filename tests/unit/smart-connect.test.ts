import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/workspace", () => ({
  requireWorkspaceRole: async (role: string) => {
    if (!["member", "admin", "owner"].includes(role)) {
      return null;
    }
    return {
      organizationId: "11111111-1111-4111-8111-111111111111",
      user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", type: "regular" },
    };
  },
}));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: async (_actor: unknown, work: () => Promise<unknown>) =>
    work(),
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: async () => ({
    canConnectIntegrations: true,
    plan: "pro",
  }),
}));
vi.mock("@/lib/integrations/google-drive/server", () => ({
  getGoogleDriveOAuthConfig: () => ({
    authSecret: "synthetic-state",
    clientId: "fixture-client",
    redirectUri: "https://workspace.example.invalid/callback",
  }),
}));

const { connectPlanFor, mcpClientTemplate, N8N_WEBHOOK_TEMPLATE } =
  await import("@/lib/integrations/smart-connect");
const pending = await import("@/lib/agent/pending-task");

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("Smart Connect picks the way to connect from what the platform implements", () => {
  it("Google: the official consent screen, scopes shown with read/write, and a read-only option", () => {
    const plan = connectPlanFor("gmail", "/chat/abc-123");
    expect(plan.method).toBe("oauth");
    expect(plan.needsPastedSecret).toBe(false);
    expect(plan.connectUrl).toBe(
      "/api/integrations/google-drive/connect?returnTo=%2Fchat%2Fabc-123&product=gmail"
    );
    expect(plan.readOnlyConnectUrl).toBe(
      "/api/integrations/google-drive/connect?returnTo=%2Fchat%2Fabc-123&product=gmail&access=read"
    );
    const writes = plan.scopes
      .filter((line) => line.write)
      .map((line) => line.scope);
    expect(writes).toEqual([
      "https://www.googleapis.com/auth/gmail.send",
      "https://www.googleapis.com/auth/calendar.events",
    ]);
    expect(plan.scopes.filter((line) => !line.write)).toHaveLength(2);
  });

  it("GitHub: OAuth with its real scopes, and says plainly there is no read-only grant", () => {
    const plan = connectPlanFor("github", "/chat/abc-123");
    expect(plan.method).toBe("oauth");
    expect(plan.connectUrl).toBe(
      "/api/integrations/github/connect?returnTo=%2Fchat%2Fabc-123"
    );
    expect(plan.scopes.map((line) => line.scope)).toEqual([
      "repo",
      "read:user",
    ]);
    expect(plan.readOnlyConnectUrl).toBeNull();
    expect(plan.readOnlyNote?.en).toMatch(/no read-only grant/);
  });

  it("Calendar does not offer a Google grant that only connects Drive and Gmail", () => {
    const plan = connectPlanFor("google_calendar");
    expect(plan.readOnlyConnectUrl).toBeNull();
    expect(plan.readOnlyNote?.en).toContain("does not connect Calendar");
    expect(
      plan.scopes.some((line) => line.scope.endsWith("calendar.events"))
    ).toBe(true);
  });

  it("n8n is a webhook connection, Ryze is MCP, key providers are API keys", () => {
    expect(connectPlanFor("n8n").method).toBe("webhook");
    expect(connectPlanFor("n8n").connectUrl).toBe(
      "/settings/integrations?advanced=n8n#connector-settings"
    );
    expect(connectPlanFor("n8n", "/chat/abc-123").connectUrl).toBe(
      "/settings/integrations?advanced=n8n&returnTo=%2Fchat%2Fabc-123#connector-settings"
    );
    expect(connectPlanFor("ryze").method).toBe("mcp");
    expect(connectPlanFor("cloudflare").method).toBe("api_key");
    expect(connectPlanFor("cloudflare").needsPastedSecret).toBe(true);
  });

  it("asks the user to paste a secret only when the provider has no consent screen", () => {
    for (const id of [
      "github",
      "vercel",
      "linkedin",
      "gmail",
      "google_drive",
      "google_calendar",
    ]) {
      expect(connectPlanFor(id).needsPastedSecret).toBe(false);
    }
  });

  it("never sends the user back anywhere but a chat on this site", () => {
    expect(
      connectPlanFor("github", "https://evil.example/chat/x").connectUrl
    ).toBe("/api/integrations/github/connect");
    expect(connectPlanFor("github", "//evil.example").connectUrl).toBe(
      "/api/integrations/github/connect"
    );
  });

  it("requests only the selected Google product's read scope on redirect", async () => {
    const { GET } = await import(
      "@/app/api/integrations/google-drive/connect/route"
    );
    const origin = "https://workspace.example.invalid";
    const expected: Record<string, string> = {
      gmail: "https://www.googleapis.com/auth/gmail.readonly",
      google_drive: "https://www.googleapis.com/auth/drive.readonly",
    };
    for (const provider of ["gmail", "google_drive"]) {
      const plan = connectPlanFor(provider, "/chat/abc-123");
      if (!plan.readOnlyConnectUrl) {
        throw new Error("Missing read-only connection choice");
      }
      const link = new URL(plan.readOnlyConnectUrl, origin);
      const response = await GET(new Request(link));
      expect(response.status).toBe(307);
      const consent = new URL(response.headers.get("location") ?? "");
      expect(consent.origin).toBe("https://accounts.google.com");
      expect(consent.searchParams.getAll("scope")).toEqual([
        expected[provider],
      ]);
      expect(consent.searchParams.get("include_granted_scopes")).toBe("false");
      link.searchParams.append("access", "full");
      expect((await GET(new Request(link))).status).toBe(400);
    }
  });

  it("templates carry placeholders, never a secret", () => {
    const n8n = JSON.stringify(N8N_WEBHOOK_TEMPLATE);
    const mcp = JSON.stringify(mcpClientTemplate("https://zooka-ai.com"));
    expect(n8n).toMatch(/headerAuth/);
    expect(mcp).toMatch(/<ZOOKA MCP key from \/settings\/mcp>/);
    expect(mcp).toMatch(/https:\/\/zooka-ai\.com\/api\/mcp/);
    for (const text of [n8n, mcp]) {
      expect(text).not.toMatch(/sk_|ghp_|xox[bp]-|AIza|eyJhbGci/);
    }
  });

  it("the Smart Connect API reads no credential", () => {
    const route = read("app/api/integrations/smart-connect/route.ts");
    expect(route).not.toMatch(
      /getIntegrationTokens|getOAuthAccessToken|getStoredOAuthTokenBundle|encrypted/
    );
  });
});

describe("the request in progress survives the consent screen", () => {
  afterEach(() => vi.unstubAllGlobals());

  function fakeWindow() {
    const map = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
      },
    });
  }

  it("is saved before leaving and taken once on return for the same provider", () => {
    fakeWindow();
    pending.rememberLastUserMessage("chat-1", "read my latest emails");
    expect(pending.savePendingTask("chat-1", "github", 1000)?.text).toBe(
      "read my latest emails"
    );
    expect(pending.takePendingTask("chat-1", "vercel", 2000)).toBeNull();
    expect(pending.takePendingTask("chat-1", "github", 2000)?.text).toBe(
      "read my latest emails"
    );
    expect(pending.takePendingTask("chat-1", "github", 3000)).toBeNull();
  });

  it("Gmail and Calendar resume on the Google callback (connected=google_drive)", () => {
    fakeWindow();
    pending.rememberLastUserMessage("chat-2", "summarise my inbox");
    pending.savePendingTask("chat-2", "gmail", 1000);
    expect(pending.takePendingTask("chat-2", "google_drive", 2000)?.text).toBe(
      "summarise my inbox"
    );
  });

  it("matches a combined Google grant to its pending product, and preserves a task outside a single grant", () => {
    fakeWindow();
    pending.rememberLastUserMessage("calendar-chat", "read my calendar");
    pending.savePendingTask("calendar-chat", "google_calendar", 1000);
    expect(
      pending.takePendingTask("calendar-chat", "gmail", 2000, ["gmail"])
    ).toBeNull();
    expect(
      pending.takePendingTask("calendar-chat", "google_drive", 2000, [
        "google_drive",
      ])
    ).toBeNull();
    expect(
      pending.takePendingTask("calendar-chat", "gmail", 2000, [
        "gmail",
        "google_calendar",
      ])?.requestedProvider
    ).toBe("google_calendar");
  });

  it("expires after 30 minutes, and can be put back after a failed check", () => {
    fakeWindow();
    const now = Date.now();
    pending.rememberLastUserMessage("chat-3", "list repos");
    const task = pending.savePendingTask("chat-3", "github", now);
    expect(
      pending.takePendingTask(
        "chat-3",
        "github",
        now + pending.PENDING_TASK_MAX_AGE_MS + 1
      )
    ).toBeNull();
    pending.restorePendingTask(task as NonNullable<typeof task>);
    expect(pending.takePendingTask("chat-3", "github", now + 10)?.text).toBe(
      "list repos"
    );
  });

  it("the chat resumes only after a live check returns VERIFIED, and keeps the request otherwise", () => {
    const chat = read("components/chat.tsx");
    const block = chat.slice(
      chat.indexOf("const resumedRef = useRef(false);"),
      chat.indexOf('const urlQuery = searchParams.get("query");')
    );
    expect(block).toMatch(/searchParams\.get\("connected"\)/);
    expect(block).toMatch(/checkReturningConnection\(\s*id,\s*connected/);
    expect(block).toMatch(
      /if \(verified\) \{[\s\S]*sendMessage\(\{\s*role: "user",\s*parts: \[\{ type: "text", text: task\.text \}\],?\s*\}\)/
    );
    expect(chat).toMatch(/rememberLastUserMessage\(id, sentText/);
  });

  it("Smart Connect and tool-card reconnect links both keep the request before leaving", () => {
    expect(read("components/smart-connect/smart-connect-center.tsx")).toMatch(
      /if \(chatId\)\s*\{\s*savePendingTask\(chatId, plan\.providerId\);\s*\}\s*window\.location\.assign\(url\);/
    );
    expect(read("components/agent/tool-execution-card.tsx")).toMatch(
      /keepRequestForReturn\(reconnect\.returnTo, reconnect\.provider\)/
    );
  });
});

describe("Smart Connect never shows a stored credential as working", () => {
  it("checks stored connections live when it opens, and labels them Connected · not verified until then", () => {
    const center = read("components/smart-connect/smart-connect-center.tsx");
    expect(center).toMatch(
      /A credential alone is not "connected": check every stored one live/
    );
    expect(center).toMatch(/filter\(\(id\) => stored\.has\(id\)\)/);
    const status = read("lib/agent/connector-status.ts");
    expect(status).toMatch(
      /CONNECTED: \{ ar: "متصل · لم يُتحقق بعد", en: "Connected · not verified yet" \}/
    );
    expect(status).toMatch(/AUTH_EXPIRED: \{ ar: "منتهي", en: "Expired" \}/);
    expect(status).toMatch(
      /NOT_CONFIGURED: \{ ar: "يحتاج إعداداً", en: "Setup required" \}/
    );
  });

  it("shows the scopes before the consent screen and offers read-only when the provider has it", () => {
    const center = read("components/smart-connect/smart-connect-center.tsx");
    expect(center).toMatch(
      /if \(plan\.method === "oauth"\) \{\s*setConsent\(plan\);/
    );
    expect(center).toMatch(/consent\.readOnlyConnectUrl \?/);
  });

  it("explains the actual Calendar grant and offers read-only when it covers the task", () => {
    const settings = read("app/(chat)/settings/integrations/page.tsx");
    expect(settings).toContain(
      "One or more Google services need to reconnect."
    );
    expect(settings).toContain(
      "grant only the permissions needed for your task"
    );
    expect(settings).toContain("وامنح الصلاحيات اللازمة لمهمتك فقط");
    const permissions = connectPlanFor("google_calendar").scopes;
    expect(
      permissions.find((item) => item.scope.endsWith("/calendar.events"))?.en
    ).toBe("Read and create calendar events");
    expect(
      permissions.every(
        (item) => !/you approve|بموافقتك/i.test(item.en + item.ar)
      )
    ).toBe(true);
  });

  it("opens the Google disclosure before its scoped choices and keeps other configured handoffs direct", () => {
    const center = read("components/smart-connect/smart-connect-center.tsx");
    expect(center).toMatch(
      /if \(plan\.action === "consent"\) \{\s*go\(plan, plan\.connectUrl\);/
    );
    const googleDisclosure = center.indexOf(
      "if (googleConsentPlan(plan, plan.connectUrl)) {"
    );
    const directHandoff = center.indexOf('if (plan.action === "consent")');
    expect(googleDisclosure).toBeGreaterThanOrEqual(0);
    expect(directHandoff).toBeGreaterThan(googleDisclosure);
    expect(center.slice(googleDisclosure, directHandoff)).toMatch(
      /setConsent\(plan\);\s*return;/
    );
    const gmail = connectPlanFor("gmail");
    expect(gmail.connectUrl).not.toContain("access=read");
    expect(gmail.readOnlyConnectUrl).toContain("access=read");
  });
});
