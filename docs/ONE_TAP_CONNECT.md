# One-tap connect: the one-time app registrations

Every connector below already has a one-tap flow in the code: the user presses **Connect**, signs in
on the provider's own page, approves, and comes back connected. Tokens are stored encrypted per
workspace and renewed automatically where the provider issues short-lived tokens.

The flow switches on by itself for a provider as soon as ZOOKA's app for it exists, which is a
one-time step for the owner: register the app in the provider's developer console (it produces a
client secret, so only the owner does it), then add the two variables to Vercel Production, marked
Sensitive. Until then, the card says one-tap is being switched on and keeps the pasted key folded
under "Advanced".

Add both redirect URLs to every app (the user may connect from either domain):

```
https://zooka-ai.com/api/integrations/<provider>/callback
https://platform.zooka-ai.com/api/integrations/<provider>/callback
```

| Provider | `<provider>` in the URL | Vercel variables | Scopes to enable |
| --- | --- | --- | --- |
| Slack | `slack` | `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` | bot: `channels:read`, `team:read`, `chat:write` |
| Notion | `notion` | `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET` | public integration, read content |
| Shopify | `shopify` | `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET` | `read_products`, `read_orders` |
| Lovable | `lovable` | `LOVABLE_CLIENT_ID`, `LOVABLE_CLIENT_SECRET` | `openid profile email offline workspaces:read projects:read` |
| HubSpot | `hubspot` | `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET` | `oauth`, `crm.objects.contacts.read`, `crm.objects.deals.read` |
| Airtable | `airtable` | `AIRTABLE_CLIENT_ID`, `AIRTABLE_CLIENT_SECRET` | `data.records:read`, `schema.bases:read` |
| GitHub | `github` | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | `repo`, `read:user` |
| Vercel | `vercel` | `VERCEL_CLIENT_ID`, `VERCEL_CLIENT_SECRET` | set on the integration |
| LinkedIn | `linkedin` | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | `openid profile email w_member_social` |
| Meta (Facebook pages, Instagram) | `meta` | `FACEBOOK_LOGIN_CLIENT_ID`, `FACEBOOK_LOGIN_CLIENT_SECRET` | page and Instagram scopes |
| X | `x` (zooka-ai.com only) | `X_CLIENT_ID`, `X_CLIENT_SECRET` | `tweet.read tweet.write users.read offline.access` |

Services with no third-party sign-in (Telegram bot, Twilio, Cloudflare, ImprovMX, n8n, WhatsApp
Cloud API numbers, the ad platforms' developer tokens) keep the key as their only way to connect.

ZOOKA never creates accounts on other services for a user and never pulls tokens out of one on its
own. A user without an account is sent to the provider's own sign-up page, then connects here.
