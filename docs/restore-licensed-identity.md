# Restore licensed identity — PR only

Latest owner request supersedes visual masking. Deleted the masking policy,
helper and tests; restored canonical legal identity in public copy and footer.
Contact exports read sealed identity only; display formatting groups the sealed
local number, and telephone/WhatsApp links derive from the canonical E.164 value.
No encrypted payload, key or generated identity was changed. A digest assertion
checks the canonical phone without adding its plaintext to source.

The rendered gate visits `/privacy`, `/terms` and `/refund` with each language
cookie. It checks the document language and direction, the operator block and
telephone link **inside the policy**, and the shared footer separately. Both the
CI build and `pnpm release:check` require the browser check to run.

Attempted BRAND_RENDER_GATE=strict pnpm release:check: BLOCKED at unseal because
BRAND_SEAL_KEY is absent locally. No substitute key/generated identity was added.
Source diff check passed; no masking exports or obsolete phone literals found
in current tracked app/components/lib/scripts/tests/docs. History is unchanged.
Acceptance build, unit suite and preview verification are NOT claimed passed.
`pnpm install --frozen-lockfile` can be checked without the identity key.
For release evidence, run `BRAND_RENDER_GATE=strict pnpm release:check` on the
reviewed commit in an authorized environment with `BRAND_SEAL_KEY`. Do not
provide the key to unreviewed code or use a substitute identity to pass CI.
No merge, production deployment or external-provider update authorized/performed.
This PR does not change or verify the live domain.
