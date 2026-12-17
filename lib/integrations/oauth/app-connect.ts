import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * One-click connect for the connector apps that used to need a pasted token
 * (Shopify, Slack, Notion, Lovable, HubSpot, Airtable). The customer presses Connect, approves on the
 * provider's own consent screen, and comes back connected: no developer
 * console, no token to copy.
 *
 * The result is stored in exactly the credential shape the pasted-token path
 * already produces (Shopify: "TOKEN|store.myshopify.com"), so every existing
 * connector operation, probe and readiness check keeps working unchanged.
 *
 * ZOOKA registers one app per provider (env PREFIX_CLIENT_ID / _SECRET). Until
 * that app exists the card keeps offering the pasted token, so nothing that
 * works today is taken away.
 */
export type AppConnectProviderId =
  "shopify" | "slack" | "notion" | "lovable" | "hubspot" | "airtable";

export interface AppConnectClient {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface AppConnectDefinition {
  id: AppConnectProviderId;
  envPrefix: string;
  scopes: string[];
  /** The store domain the customer types; only Shopify needs one. */
  needsShop: boolean;
  /** Proof Key for Code Exchange (S256): the provider requires it. */
  pkce?: boolean;
  authorizeUrl(input: {
    client: AppConnectClient;
    state: string;
    shop: string | null;
    codeChallenge?: string;
  }): string;
  tokenRequest(input: {
    client: AppConnectClient;
    code: string;
    shop: string | null;
    codeVerifier?: string;
  }): { url: string; init: RequestInit };
  /**
   * Renewal of a short-lived access token with the stored refresh token. Only
   * providers whose access token expires (HubSpot: 30 minutes, Airtable: 60)
   * define it; the generic renewer then keeps the connection alive unattended.
   */
  refreshRequest?(input: { client: AppConnectClient; refreshToken: string }): {
    url: string;
    init: RequestInit;
  };
  /** Turns the token response into the stored connector credential. */
  credentialFrom(
    payload: Record<string, unknown>,
    shop: string | null
  ): string | null;
}

const SHOP_PATTERN = /^[a-z0-9][a-z0-9-]{0,60}\.myshopify\.com$/;

/**
 * Accepts "mystore", "mystore.myshopify.com" or a pasted admin URL and returns
 * the canonical myshopify host, or null. Nothing outside *.myshopify.com is
 * ever contacted, so the store field cannot be turned into a request to an
 * arbitrary host.
 */
export function normalizeShopDomain(
  raw: string | null | undefined
): string | null {
  if (!raw) {
    return null;
  }
  let value = raw.trim().toLowerCase();
  value = value.replace(/^https?:\/\//, "").split(/[/?#]/)[0] ?? "";
  if (!value) {
    return null;
  }
  const host = value.includes(".") ? value : `${value}.myshopify.com`;
  return SHOP_PATTERN.test(host) ? host : null;
}

/**
 * Shopify signs every callback with the app secret. The check covers all query
 * parameters except the signature itself, sorted, as Shopify documents.
 */
export function verifyShopifyHmac(
  params: URLSearchParams,
  secret: string
): boolean {
  const received = params.get("hmac");
  if (!received || !/^[a-f0-9]{64}$/i.test(received)) {
    return false;
  }
  const message = [...params.entries()]
    .filter(([key]) => key !== "hmac" && key !== "signature")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  const expected = createHmac("sha256", secret).update(message).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received.toLowerCase(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A fresh PKCE verifier: 64 base64url characters, inside RFC 7636's 43-128 range. */
export function createPkceVerifier(): string {
  return randomBytes(48).toString("base64url");
}

export function pkceChallengeFor(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function basic(client: AppConnectClient) {
  return `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString("base64")}`;
}

const FORM = {
  "Content-Type": "application/x-www-form-urlencoded",
  Accept: "application/json",
};

/** Refresh token and expiry from any OAuth 2 token response; never invents an expiry. */
export function oauthTokenMetadata(
  payload: Record<string, unknown>,
  now = Date.now()
): { refreshToken?: string; expiresAt: string | null } {
  const seconds = payload.expires_in;
  const expiry =
    typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
      ? new Date(now + seconds * 1000)
      : null;
  return {
    refreshToken: str(payload.refresh_token) ?? undefined,
    expiresAt: expiry ? expiry.toISOString() : null,
  };
}

export const APP_CONNECT: Record<AppConnectProviderId, AppConnectDefinition> = {
  shopify: {
    id: "shopify",
    envPrefix: "SHOPIFY",
    scopes: ["read_products", "read_orders"],
    needsShop: true,
    authorizeUrl: ({ client, state, shop }) => {
      const url = new URL(`https://${shop}/admin/oauth/authorize`);
      url.search = new URLSearchParams({
        client_id: client.clientId,
        scope: "read_products,read_orders",
        redirect_uri: client.redirectUri,
        state,
      }).toString();
      return url.toString();
    },
    tokenRequest: ({ client, code, shop }) => ({
      url: `https://${shop}/admin/oauth/access_token`,
      init: {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          client_id: client.clientId,
          client_secret: client.clientSecret,
          code,
        }),
      },
    }),
    credentialFrom: (payload, shop) => {
      const token = str(payload.access_token);
      return token && shop ? `${token}|${shop}` : null;
    },
  },
  slack: {
    id: "slack",
    envPrefix: "SLACK",
    scopes: ["channels:read", "team:read", "chat:write"],
    needsShop: false,
    authorizeUrl: ({ client, state }) => {
      const url = new URL("https://slack.com/oauth/v2/authorize");
      url.search = new URLSearchParams({
        client_id: client.clientId,
        scope: "channels:read,team:read,chat:write",
        redirect_uri: client.redirectUri,
        state,
      }).toString();
      return url.toString();
    },
    tokenRequest: ({ client, code }) => ({
      url: "https://slack.com/api/oauth.v2.access",
      init: {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          client_id: client.clientId,
          client_secret: client.clientSecret,
          code,
          redirect_uri: client.redirectUri,
        }).toString(),
      },
    }),
    // Slack answers 200 with {ok:false} on failure; only an ok bot token counts.
    credentialFrom: (payload) =>
      payload.ok === true ? str(payload.access_token) : null,
  },
  notion: {
    id: "notion",
    envPrefix: "NOTION",
    scopes: ["read_content"],
    needsShop: false,
    authorizeUrl: ({ client, state }) => {
      const url = new URL("https://api.notion.com/v1/oauth/authorize");
      url.search = new URLSearchParams({
        client_id: client.clientId,
        response_type: "code",
        owner: "user",
        redirect_uri: client.redirectUri,
        state,
      }).toString();
      return url.toString();
    },
    tokenRequest: ({ client, code }) => ({
      url: "https://api.notion.com/v1/oauth/token",
      init: {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(
            `${client.clientId}:${client.clientSecret}`
          ).toString("base64")}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          grant_type: "authorization_code",
          code,
          redirect_uri: client.redirectUri,
        }),
      },
    }),
    credentialFrom: (payload) => str(payload.access_token),
  },
  lovable: {
    id: "lovable",
    envPrefix: "LOVABLE",
    // Read-only: who signed in, a refresh token, and reading workspaces and projects.
    scopes: [
      "openid",
      "profile",
      "email",
      "offline",
      "workspaces:read",
      "projects:read",
    ],
    needsShop: false,
    pkce: true,
    authorizeUrl: ({ client, state, codeChallenge }) => {
      const url = new URL("https://lovable.dev/oauth/authorize");
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: client.clientId,
        redirect_uri: client.redirectUri,
        scope: "openid profile email offline workspaces:read projects:read",
        state,
        code_challenge: codeChallenge ?? "",
        code_challenge_method: "S256",
      }).toString();
      return url.toString();
    },
    tokenRequest: ({ client, code, codeVerifier }) => ({
      url: "https://lovable.dev/oauth/token",
      init: {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(
            `${client.clientId}:${client.clientSecret}`
          ).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: client.redirectUri,
          code_verifier: codeVerifier ?? "",
        }).toString(),
      },
    }),
    credentialFrom: (payload) => str(payload.access_token),
  },
  hubspot: {
    id: "hubspot",
    envPrefix: "HUBSPOT",
    // Read-only CRM access; "oauth" is HubSpot's base scope for every OAuth app.
    scopes: ["oauth", "crm.objects.contacts.read", "crm.objects.deals.read"],
    needsShop: false,
    authorizeUrl: ({ client, state }) => {
      const url = new URL("https://app.hubspot.com/oauth/authorize");
      url.search = new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: client.redirectUri,
        scope: "oauth crm.objects.contacts.read crm.objects.deals.read",
        state,
      }).toString();
      return url.toString();
    },
    tokenRequest: ({ client, code }) => ({
      url: "https://api.hubapi.com/oauth/v1/token",
      init: {
        method: "POST",
        headers: FORM,
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: client.clientId,
          client_secret: client.clientSecret,
          redirect_uri: client.redirectUri,
          code,
        }).toString(),
      },
    }),
    refreshRequest: ({ client, refreshToken }) => ({
      url: "https://api.hubapi.com/oauth/v1/token",
      init: {
        method: "POST",
        headers: FORM,
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: client.clientId,
          client_secret: client.clientSecret,
          redirect_uri: client.redirectUri,
          refresh_token: refreshToken,
        }).toString(),
      },
    }),
    credentialFrom: (payload) => str(payload.access_token),
  },
  airtable: {
    id: "airtable",
    envPrefix: "AIRTABLE",
    // Read-only: list the bases the user picks on Airtable's screen and read their records.
    scopes: ["data.records:read", "schema.bases:read"],
    needsShop: false,
    pkce: true,
    authorizeUrl: ({ client, state, codeChallenge }) => {
      const url = new URL("https://airtable.com/oauth2/v1/authorize");
      url.search = new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: client.redirectUri,
        response_type: "code",
        scope: "data.records:read schema.bases:read",
        state,
        code_challenge: codeChallenge ?? "",
        code_challenge_method: "S256",
      }).toString();
      return url.toString();
    },
    tokenRequest: ({ client, code, codeVerifier }) => ({
      url: "https://airtable.com/oauth2/v1/token",
      init: {
        method: "POST",
        headers: { ...FORM, Authorization: basic(client) },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: client.redirectUri,
          code_verifier: codeVerifier ?? "",
        }).toString(),
      },
    }),
    // Airtable rotates the refresh token on every renewal; the renewer stores the new one.
    refreshRequest: ({ client, refreshToken }) => ({
      url: "https://airtable.com/oauth2/v1/token",
      init: {
        method: "POST",
        headers: { ...FORM, Authorization: basic(client) },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }).toString(),
      },
    }),
    credentialFrom: (payload) => str(payload.access_token),
  },
};

export function isAppConnectProviderId(
  value: string
): value is AppConnectProviderId {
  return Object.hasOwn(APP_CONNECT, value);
}

export function isAppConnectConfigured(
  provider: AppConnectProviderId,
  env: Record<string, string | undefined> = process.env
): boolean {
  const prefix = APP_CONNECT[provider].envPrefix;
  return Boolean(env[`${prefix}_CLIENT_ID`] && env[`${prefix}_CLIENT_SECRET`]);
}

export function getAppConnectClient(
  provider: AppConnectProviderId,
  origin: string,
  env: Record<string, string | undefined> = process.env
): AppConnectClient | null {
  const prefix = APP_CONNECT[provider].envPrefix;
  const clientId = env[`${prefix}_CLIENT_ID`];
  const clientSecret = env[`${prefix}_CLIENT_SECRET`];
  const redirectUri =
    env[`${prefix}_REDIRECT_URI`] ??
    `${origin}/api/integrations/${provider}/callback`;
  if (!clientId || !clientSecret) {
    return null;
  }
  try {
    const url = new URL(redirectUri);
    if (url.protocol !== "https:" && url.hostname !== "localhost") {
      return null;
    }
  } catch {
    return null;
  }
  return { clientId, clientSecret, redirectUri };
}

/** The state signature binds the store, so a callback for another shop fails. */
export function appConnectStateKey(
  provider: AppConnectProviderId,
  shop: string | null
) {
  return shop ? `${provider}@${shop}` : provider;
}
