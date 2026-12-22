# Client hosting and domains: current release boundary

Zooka is intended to host customer sites and bill customers for hosting/domains.
The current project row is NOT a deployment. Creating it returns published:false
and previewUrl:null, never a speculative subdomain URL. Attaching a domain in
storage does not mark a project ACTIVE. Domain attachment is workspace-scoped.
No generated site code, deployment, DNS records or certificate is created here.

## Actual registrar reads

`POST /api/domains` CHECK reads Vercel's documented registrar availability and
price endpoints, not RDAP. RDAP 404 does not establish retail availability and
cannot determine premium pricing or registration restrictions.

The request accepts a domain name, not a URL. IDNs normalize to ASCII. It does
not silently strip www, schemes or paths. API responses include source and
checkedAt. Registered names have quote:null. Missing/invalid/unavailable price
responses yield quote:null, never a default price or a checkout offer. The quote
is raw registrar data for the requested period, not a guaranteed customer sale
price or reservation. Price reads may need the application's Vercel access;
configure server-side access through a reviewed integration. Managed agent
credentials are not application credentials and must not be copied into code.
Never expose a token in NEXT_PUBLIC variables or client-side requests.

PURCHASE currently returns 503 regardless of provider tokens. The previous
implementation could create a Stripe payment session when OPENPROVIDER_TOKEN
existed, but no domain_purchase fulfillment handler existed anywhere in the
repository. Charging in that state would collect money without registration.
This PR removes that unsupported checkout, not a working registrar workflow.
No charge, order or registration is created. Any existing payments from earlier
code must be reconciled separately in Stripe; this change does not audit them.

## Database release

Project storage uses DATABASE_URL before POSTGRES_URL, matching the app.
Normal requests no longer execute CREATE TABLE/INDEX on production. Generate
and review the registered client_projects migration and run it on isolated
staging before approving production. CREATE TABLE IF NOT EXISTS does not repair
an incompatible existing table. Previous self-created Project tables used jsonb
and extra partial custom-domain indexes; inspect and reconcile actual schema
before migration. Preserve history and do not blindly replay standalone SQL.

## Required next implementation (not delivered by these safety fixes)

1. A versioned source bundle or reviewed template per workspace, separate from
   arbitrary untrusted customer code executed inside the platform's runtime.
2. A provisioning worker with least-privilege hosting access, idempotent project
   creation, recorded deployment IDs, status polling and failure recovery.
3. Confirm READY deployment and routing before exposing previewUrl; never allow
   customer code to inherit platform credentials or privileged callbacks.
4. Registrar quote validation, supported-TLD contact schema, customer consent,
   ownership checks and durable domain-order records before payment collection.
5. Signed payment confirmation and idempotent registrar fulfillment; reconcile
   unknown purchase outcomes before retries. Handle registration failure with
   explicit refund/manual review rather than reporting a purchased domain.
6. DNS/SSL verification, renewal notices, cancellation/refund/transfer policy and
   ongoing hosting billing. Customer data/registrant information needs proper
   storage and consent, not application-session defaults.

No hosting infrastructure, domains, payment configuration, credentials or
production migrations were changed by this source work. The reference web
page supplied by the user was not independently inspectable; no claim of design
or functionality parity is made.

## ZOOKA Domains · unified candidate #587

Open Projects → ZOOKA Domains as the workspace owner or administrator.
CHECK still uses Vercel. Namecheap is a separate account connection in Settings → Integrations.
The service requires a stable server IPv4 configured as NAMECHEAP_CLIENT_IP and allowlisted on the Namecheap account.
Use the secure connection card only. Its verification and list read use HTTPS POST to namecheap.domains.getList.
The operator must check the owner's API eligibility before rollout. A catalogue entry does not prove connectivity.
The panel shows up to 100 domains ordered by expiration. Auto-renew is reported, not changed.
The platform sends no automatic renewal request.

For an existing site project in CREATING, generate the project-specific TXT record.
The DNS operator must currently publish that record. Verify and attach checks the live record
before conditionally saving the domain. Recheck control before provisioning. Existing bindings
are not replaced. Confirm database permissions and enforce global uniqueness across tenants before
enabling routing. Routing, certificate issuance and provider DNS edits are still pending.

### Local sandbox acceptance

The sandbox controls are restricted to a local non-production owner session, with server-only
NAMECHEAP_SANDBOX_WORKSPACE, NAMECHEAP_SANDBOX_DOMAIN (one ASCII .com, .net or .org),
NAMECHEAP_SANDBOX_USER and NAMECHEAP_SANDBOX_KEY from a dedicated sandbox account.
Allowlist the development egress IPv4 and configure NAMECHEAP_CLIENT_IP. Never share a production key.
Enter the exact configured test domain in Projects to show the one-year test controls.
Registration uses synthetic contact data. Confirm the sandbox order and expiry independently
in the test account before attempting renewal. The local .zooka-sandbox directory locks each
operation before the network call. Preserve pending records for reconciliation. This single-machine
test lock cannot replace the production ledger. Tests use simulated XML, not live account evidence.
PURCHASE and RENEW always return 503. No billing session, real purchase or renewal is enabled.
