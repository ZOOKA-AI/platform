import {
  type ConnectorSpec,
  requireFields,
  splitCredential,
} from "@/lib/integrations/connectors/types";
import { normalizeShopDomain } from "@/lib/integrations/oauth/app-connect";

const SHOPIFY_API_VERSION = "2026-07";

function shopifyRead(query: string) {
  return {
    method: "POST" as const,
    url: (fields: Record<string, string>) =>
      `https://${fields.shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
    body: () => JSON.stringify({ query }),
    contentType: "application/json",
  };
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function shopifyData(payload: Record<string, unknown>) {
  const data = object(payload.data);
  if (
    !data ||
    (Array.isArray(payload.errors) && payload.errors.length > 0) ||
    (payload.errors != null && !Array.isArray(payload.errors))
  ) {
    throw new Error("Shopify rejected the GraphQL read");
  }
  return data;
}

function productId(raw: unknown) {
  if (typeof raw !== "string") {
    return null;
  }
  const converted = Number(raw);
  return Number.isSafeInteger(converted) ? converted : raw;
}

export const SHOPIFY_CONNECTOR_SETTINGS: Omit<ConnectorSpec, "providerId"> = {
  label: "Shopify",
  labelAr: "شوبيفاي",
  credentialType: "oauth",
  credentialHintEn:
    "Admin API token and store domain, pasted as TOKEN|store.myshopify.com",
  credentialHintAr:
    "توكن Admin API ونطاق المتجر بصيغة TOKEN|store.myshopify.com",
  parse: (raw) => {
    const [token, shop] = splitCredential(raw);
    // #538: a pasted credential accepts a store host or its root URL only. A path, query,
    // fragment, port, userinfo or encoded separator is refused, never normalized away.
    const typed = (shop ?? "")
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/$/, "");
    // A bare store name ("mystore") was accepted before and still is: one label, nothing else.
    const host = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(typed)
      ? `${typed}.myshopify.com`
      : typed;
    if (
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(host) ||
      normalizeShopDomain(host) !== host
    ) {
      throw new Error("Invalid Shopify store domain.");
    }
    return requireFields({ token: token ?? "", shop: host }, ["token", "shop"]);
  },
  auth: { kind: "headers", headers: { "X-Shopify-Access-Token": "{token}" } },
  verify: shopifyRead(
    "query ZookaShop { shop { name email myshopifyDomain primaryDomain { host } } }"
  ),
  describe: (payload) => {
    const shop = object(shopifyData(payload).shop);
    const shopDomain = text(shop?.myshopifyDomain);
    if (!shopDomain) {
      throw new Error("Shopify returned no store for this token");
    }
    return {
      accountId: text(object(shop?.primaryDomain)?.host) ?? shopDomain,
      accountName: text(shop?.name),
      extra: { shopDomain, shopEmail: text(shop?.email) },
    };
  },
  operations: [
    {
      id: "list_products",
      titleEn: "List products",
      titleAr: "سرد المنتجات",
      kind: "read",
      ...shopifyRead(
        "query ZookaProducts { products(first: 10, sortKey: ID) { nodes { legacyResourceId title descriptionHtml vendor productType createdAt handle updatedAt } } }"
      ),
      mapResponse: (payload) => {
        const nodes = object(shopifyData(payload).products)?.nodes;
        if (!Array.isArray(nodes)) {
          throw new Error("Shopify returned no product list");
        }
        return {
          products: nodes.map((value) => {
            const row = object(value);
            return {
              id: productId(row?.legacyResourceId),
              title: text(row?.title),
              body_html:
                typeof row?.descriptionHtml === "string"
                  ? row.descriptionHtml
                  : null,
              vendor: typeof row?.vendor === "string" ? row.vendor : null,
              product_type:
                typeof row?.productType === "string" ? row.productType : null,
              created_at: text(row?.createdAt),
              handle: text(row?.handle),
              updated_at: text(row?.updatedAt),
            };
          }),
        };
      },
      collectionPath: "products",
      docsUrl:
        "https://shopify.dev/docs/api/admin-graphql/2026-07/queries/products",
    },
    {
      id: "count_orders",
      titleEn: "Count orders",
      titleAr: "عدّ الطلبات",
      kind: "read",
      ...shopifyRead(
        "query ZookaOrderCount { ordersCount(limit: null) { count precision } }"
      ),
      mapResponse: (payload) => {
        const result = object(shopifyData(payload).ordersCount);
        const count = result?.count;
        if (
          typeof count !== "number" ||
          !Number.isSafeInteger(count) ||
          count < 0 ||
          result?.precision !== "EXACT"
        ) {
          throw new Error("Shopify returned no exact order count");
        }
        return { count };
      },
      docsUrl:
        "https://shopify.dev/docs/api/admin-graphql/2026-07/queries/ordersCount",
    },
  ],
  blockers: [
    "Install an authorized app in the store to grant Admin API access.",
  ],
  scopes: ["read_products", "read_orders"],
  docsUrl:
    "https://shopify.dev/docs/apps/build/authentication-authorization/manage-access-scopes",
  writeStatus:
    "Product and order changes are not implemented; reads only in this release.",
};
