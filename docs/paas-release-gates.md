# Client hosting and domains

## Historical baseline before ORD-040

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
Use the DNS controls below or have the DNS operator publish that record. Verify and attach checks the live record
before conditionally saving the domain. Recheck control before provisioning. Existing bindings
are not replaced. Confirm database permissions and enforce global uniqueness across tenants before
enabling routing. Hosted acceptance for routing, certificate issuance and provider DNS edits is still pending.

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
Legacy PURCHASE and RENEW requests without verified offers always return 503.

## Current release controls

The server and Projects page use `lib/domains/release.ts` for separate order,
hosting and DNS decisions. All three remain closed, including in production.
A subscription entitlement or a connected provider does not activate them.
The owner may request prices, save and restore private revisions and verify an
existing deployment. Manual TXT verification remains available. No live order,
public site deployment, provider routing or DNS write is available through this API.
Keep the local sandbox separate.

Review each capability before changing its decision. Orders require a guaranteed
debit ceiling, reconciliation and refund evidence. Hosting needs isolated,
cost-approved deployment and recovery tests. DNS requires safe zone handling,
domain ownership checks and routing and HTTPS evidence. Automated launch needs
all three decisions. The steps below describe the implementation after approval.

## Production integration candidate, pending hosted verification

1. The owner can create a site in Projects → ZOOKA Sites, edit a single self-contained HTML file and restore any of five saved revisions. Saving changes does not publish. The preview blocks scripting and external assets. Site storage uses the existing Project.templateConfig JSON column. Verify its schema and runtime permissions before rollout.
2. Connect workspace Vercel with project and deployment permissions. Publish submits static files to a dedicated project in that account. Verify checks READY and the exact public release marker via HTTPS without redirects. A pending claim after a timeout requires checking the provider before any manual remediation. No customer code runs inside the platform server.
3. In ZOOKA Domains enter a standard ASCII .com, .net or .org name, load sites and select the site. Only the owner can request Namecheap pricing. The quote expires in five minutes. Manual renewal covers an unexpired domain in the first 100 listed names with auto-renew off. No premium or early-access orders. A Vercel availability response is never an order quote.
4. CONFIRM_ORDER is production-only and debits the linked Namecheap account directly. It requires a matching offer, an explicit charge acknowledgement, typed domain and, for registration, contact information for the four roles. The service checks the base price and reported ICANN fee again. Namecheap does not accept a maximum debit for ordinary registrations. Taxes and fees can affect the total. No Stripe charge or reseller margin is included.
5. An atomic claim records the request before submission. After an unclear result inspect Namecheap order history, domain, expiry and payment before reconciliation. Never retry a pending debit automatically. Record the order ID and charged amount on success. Customer support must reconcile exceptions and refund requests with the registrar. Do not log raw responses or contact details.
6. Deploy first. For the most recent ZOOKA registration on the site within 24 hours, the owner may initialize an empty Namecheap zone with apex A and proof TXT using the hosting provider's recommended IPv4. Do not edit the zone concurrently as Namecheap replaces the entire record set. Any detected existing record blocks this path. For Vercel DNS the proof can be added separately. Other zones require manual configuration.
7. Verify the TXT record and save the binding. Reopen the site and enable the domain. The host manages certificate issuance. Verify again after propagation. Never report a working custom domain from a DNS or API acknowledgement alone. The connector, business authorization, production charges, DNS and SSL need live evidence before release.

### Optional launch after registration

Import the single HTML page into the selected site's editor and review the saved revision. A ten-year .com registration requires its own ten-year price row. The displayed total is an estimate. The linked registrar balance funds one debit for the full term. There is no installment agreement. The receipt screen reports the registrar's auto-renew setting when available. It cannot enable auto-renew.

With publication selected, keep the tab open. The app checks for a saved revision and hosting access before ordering. This check cannot guarantee deployment permission. A confirmed registration starts deployment of that revision, followed by readiness checks, empty-zone initialization, TXT verification, binding and HTTPS verification. If interrupted, inspect the existing receipt, deployment, DNS records and binding before continuing from the site controls. Never resubmit a purchase to resume publication.

The project link accepts a .com domain and a one-, two- or ten-year registration term. It never authorizes a charge. For Abrar use the two-year quote only. Registration requests free domain privacy for .com. Check the returned privacy and auto-renew statuses independently. Missing provider evidence is displayed as unconfirmed.
