# ZOOKA-AI architecture map

How the repositories, deployments and integrations fit together on 2026-11-30. Read
[PROJECT_REGISTRY.md](PROJECT_REGISTRY.md) for the per-repository facts; this page shows the shape.

```mermaid
flowchart TB
  subgraph Users
    U1[Customer browser]
    U2[Telegram / WhatsApp user]
    U3[Agent caller via MCP]
  end

  subgraph Edge
    V[Vercel project chatbot<br/>zooka-ai.com · www · platform.zooka-ai.com]
  end

  subgraph Core["ZOOKA-AI/platform (Apache-2.0, protected main)"]
    A1[app/ chat, studio, agents, workspace, billing]
    A2[lib/ tools, quota, integrations, agents]
    A3[api/ routes: agent, chat, integrations, webhooks, admin]
    DB[(Supabase Postgres<br/>krzfrsaquvmwctsajhlm<br/>RLS on all public tables)]
  end

  subgraph Automation["n8n (helmyharoon817979.n8n-wsk.com)"]
    N1[ZOOKA Command Center<br/>CGk3UDY5Uo1KEzc3]
    N2[ZOOKA command executor<br/>OlwavaP6ZXcQ9eoi]
    N3[Daily Arabic articles<br/>WdS8KKtBpnaVxBUW]
    N4[GitHub Sponsors sync<br/>SdwUmEJZOTYdPBhl]
    N5[Fault monitoring<br/>6RvazOIx1Lir9h4V]
    N6[WhatsApp inbound<br/>LcfaYc2oKawoMuLr]
  end

  subgraph Products["Satellite products (own repo, own data)"]
    Z1[Zekr AI<br/>zekr.by.zooka-ai.com<br/>zekr-ai-quran-tafseer]
    Z2[AIS agent<br/>zooka-ais-agent.vercel.app]
    R1[Royal Haroon site<br/>royalharoon.com]
    F1[Oval Factory ERP<br/>factory-erp-core]
  end

  subgraph External
    G[GitHub API / OAuth]
    S[Stripe]
    M[Meta WhatsApp Cloud API]
    T[Telegram Bot API]
    C[Cloudflare Workers AI]
    L[LiveKit]
  end

  U1 --> V --> A1
  A1 --> A2 --> A3 --> DB
  U2 --> N6 --> A3
  A3 --> M
  A3 --> T
  A2 --> C
  A2 --> L
  A3 --> S
  A3 --> G
  N1 --> G
  N2 --> G
  N2 --> V
  N3 --> G
  N4 --> G
  N5 --> DB
  U3 --> A3
  Z1 -.->|own database| DB
  Z2 -.->|own env| V
  R1 -.->|separate business, no shared credentials| DB
  F1 -.->|separate business| DB
```

## Reading the map

**One product, one edge.** Every public ZOOKA-AI route is served by the single Vercel project
`chatbot` on three domains. There is no second front end and no CDN in front of it, so a deployment
either works on all three domains or on none, which makes the live check simple: one production
deployment id, three `curl`s.

**Data stays in one place.** The platform talks to Supabase `krzfrsaquvmwctsajhlm` through Drizzle.
Row level security is on for every public table, the runtime role has no grant on the sensitive
tables, and tenant scoping is `organizationId` on every query. Backups are taken through the
application (`/api/admin/backup`), not through Supabase's PITR, which is off.

**Automation is out of process.** n8n never holds product credentials. It holds one shared secret
per integration and calls back into the app; the app holds the OAuth tokens. The WhatsApp path is
Meta → n8n → `app/api/webhooks/support` → database → reply, with the HMAC check living in the app
because this n8n build cannot preserve a raw body.

**Satellites are independent on purpose.** Zekr AI, the AIS agent, the Royal Haroon site and Oval
Factory ERP each keep their own repository, database and credentials. They share no secret with the
platform and are never imported into it. That is the separation rule, and it is why the platform can
ship without waiting for them.

**What is deliberately absent.** No shared monorepo, no package published from the platform, no
second production domain pointing at a different build, and no n8n workflow that can write product
data without going through an authenticated route.
