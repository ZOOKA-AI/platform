# ZOOKA-AI PROJECT REGISTRY

Single source of truth for every repository under the `ZOOKA-AI` account: what it is, whether it is
alive, what it depends on, and how healthy it is.

**Owner:** ZOOKA-AI (account `ZOOKA-AI`, id 1182116006 for `platform`) · **Official contact:**
info@zooka-ai.com · **Audited:** 2026-11-30 · **Method:** GitHub API (repos, commits, check-runs,
Dependabot alerts, branch protection), Vercel API (7 projects, domains, production deployments),
n8n API (102 workflows searched for repository references).

Nothing in this file is inferred from memory: every row is the result of an API read on the date
above. Where a fact could not be established, the cell says so instead of guessing.

## 1. Live products

| Project | Repository | Owner | Status | Production URL | Dependencies | CI | Security | Deployment | Last verified |
|---|---|---|---|---|---|---|---|---|---|
| **ZOOKA-AI Platform** (main product) | `ZOOKA-AI/platform` | ZOOKA-AI | **PRODUCTION** | zooka-ai.com · www.zooka-ai.com · platform.zooka-ai.com | Supabase `krzfrsaquvmwctsajhlm`, Vercel `chatbot`, n8n ×3, Stripe, GitHub/Vercel OAuth, Cloudflare Workers AI | green (`gate`, CodeQL ×2) | 6 open alerts, **0 critical** | READY, commit `5fcdd353` | 2026-11-30 |
| **Zekr AI** (Quran & tafseer) | `ZOOKA-AI/zekr-ai-quran-tafseer` | ZOOKA-AI | **PRODUCTION** | zekr.by.zooka-ai.com · quran.zekr.by.zooka-ai.com | Vercel `zekr-ai`, own Supabase (not audited here) | green on `main` | 80 open alerts, 1 critical | READY | 2026-11-30 |
| **Royal Haroon site** (separate business) | `ZOOKA-AI/royalharoon` | ZOOKA-AI | **PRODUCTION** (Royal project) | royalharoon.com | Lovable export, Vite | green on `main` | ≥100 open alerts, 1 critical | not linked to a `zooka-ai1` Vercel project | 2026-11-30 |

## 2. Experimental and internal

| Project | Repository | Status | Where it runs | CI | Security | Note |
|---|---|---|---|---|---|---|
| AIS agent | `ZOOKA-AI/zooka-ais-agent` (private) | EXPERIMENTAL | Vercel `zooka-ais-agent`, READY | green on `main` | 79 alerts, **12 critical** | `eve init` bootstrap, 3 commits |
| Oval Factory ERP | `ZOOKA-AI/factory-erp-core` (private) | EXPERIMENTAL | not deployed | green on `main` | 35 alerts, 4 critical | separate business domain, keeps its own credentials |
| Royal Almrzooq | `ZOOKA-AI/royalalmarzooq-z` | EXPERIMENTAL | Base44 export | green on `main` | 79 alerts, 1 critical | Royal-family content, not ZOOKA |
| Royal Haroon assets | `ZOOKA-AI/royal-haroon-core` (private) | INTERNAL | not deployed | no CI | 0 | HTML asset vault for Royal |
| Royal cleaning app | `ZOOKA-AI/Royal-Cleaning-Sterilization` | EXPERIMENTAL | not deployed | no CI | 0 | AI Studio export |
| Nova Cleanae | `ZOOKA-AI/novacleanae` | EXPERIMENTAL | not deployed | no CI | 0 | AI Studio export |
| Zooka Royal | `ZOOKA-AI/zooka-royal` | EXPERIMENTAL | not deployed | no CI | 0 | AI Studio export, mixes the two brands |
| Early access | `ZOOKA-AI/early-access` (private) | INTERNAL | — | no CI | 0 | sponsor perk repo, referenced by n8n `SdwUmEJZOTYdPBhl` |
| Profile | `ZOOKA-AI/ZOOKA-AI` | PRODUCTION (profile) | github.com/ZOOKA-AI | no CI | 0 | profile README |

## 3. Templates and superseded copies

| Repository | Origin | Status | CI | Security | Decision |
|---|---|---|---|---|---|
| `ZOOKA-AI/nextjs-ai-chatbot` | copy of the Vercel AI Chatbot template (Apache-2.0) | SUPERSEDED by `platform` | green | 0 | keep as reference, attribution preserved in `platform/NOTICE` |
| `ZOOKA-AI/nextjs-boilerplate` | third-party boilerplate | SUPERSEDED | green | 66 alerts, 8 critical | not deployed; archive candidate |
| `ZOOKA-AI/nextjs-with-supabase` | Supabase starter template | SUPERSEDED | failing (Dependabot run) | 1 alert | not deployed; archive candidate |

## 4. Forks (upstream projects, not ours)

| Repository | Upstream | Why it is here |
|---|---|---|
| `ZOOKA-AI/n8n-docs` | n8n docs | reference for workflow documentation |
| `ZOOKA-AI/supabase-swift` | supabase-swift | reference for the Swift client |

Forks keep their upstream licence and history untouched.

## 5. Empty placeholders (no code)

Ten repositories hold a README and nothing else: `zooka-ai-cosmos`, `omni-gemini-dashboard`,
`zooka-os-version-7`, `zeker-motion-ai`, `wiyak-content-assistant`, `social-media-automation-seo`,
`smart-marketing-assistant`, `seo-google-maps-optimizer`, `royal-cleaning-social-media`,
`ai-model-design-print`. All were created on 2026-10-26, have 4–5 commits, no CI, no deployment and
no dependencies. They are names reserved for ideas, not projects. Nothing was deleted.

## 6. Duplicates and overlaps found

1. **`zekr-ai-quran-tafseer` vs `quran.zekr.by.zooka-ai.com`** — two implementations of the same
   product. The first is the Next.js app that the Vercel project `zekr-ai` actually serves, and both
   production domains point at it. The second is an older Base44 export (360 commits) that no
   deployment references. **Recommendation:** freeze the Base44 export as an archive, keep one
   implementation.
2. **`studio` is not the studio** — `ZOOKA-AI/studio` contains a *Royal Clean dashboard*
   (`src/app/layout.tsx`: title «Royal Clean Dashboard», `dir="rtl"`), not the ZOOKA studio, which
   lives inside `platform` under `/studio`. It is also broken: `src/middleware.ts` and
   `src/app/providers.tsx` contain a prose description instead of code, so `tsc` and `next build`
   both fail, and `npm ci` fails on a `zod` peer conflict (`@genkit-ai/next` needs `zod ^3.24.1`,
   the root asks for `^4.6.6`). No Vercel project has ever deployed it.
   **Recommendation:** do not repair in place. Decide whether the Royal dashboard belongs to the
   Royal project (move it there) and then either rebuild it as a thin client of `platform` or
   archive it. No deletion performed.
3. **`nextjs-ai-chatbot` / `nextjs-boilerplate` / `nextjs-with-supabase`** — three template copies
   whose functionality is fully absorbed by `platform`. They add alert noise (67 advisories) without
   adding capability.
4. **`royalharoon` / `royalalmarzooq-z` / `Royal-Cleaning-Sterilization` / `novacleanae` /
   `zooka-royal` / `royal-haroon-core`** — six repositories carrying Royal Haroon content inside the
   ZOOKA-AI account. Per the project-separation rule they must not be merged into `platform`, must
   not share credentials with ZOOKA, and are left untouched apart from this note.

## 7. Platform as the centre

`ZOOKA-AI/platform` is the only repository with a protected `main`, a release gate, CodeQL, secret
scanning with push protection, a Dependabot policy, an Apache-2.0 licence, the product domains and
the production database. Everything else is either a satellite product with its own domain
(`zekr-ai`, `royalharoon`, `factory-erp-core`), an experiment, a template copy, a fork or a
placeholder. Shared capability is added to `platform` and consumed from there; a satellite keeps its
own repository, database and credentials, and never imports `platform` code by copy-paste.

## 8. Integration map (verified)

| Link | Evidence |
|---|---|
| `platform` → Vercel `chatbot` | project `link.repo = ZOOKA-AI/platform`, production READY on `5fcdd353` |
| `platform` → Supabase | production `krzfrsaquvmwctsajhlm` (ap-southeast-1), RLS on all public tables |
| `platform` → n8n | `WdS8KKtBpnaVxBUW`, `CGk3UDY5Uo1KEzc3`, `OlwavaP6ZXcQ9eoi` (all active, updated to the new repo path) |
| `early-access` → n8n | `SdwUmEJZOTYdPBhl` (GitHub Sponsors invite sync) |
| `studio` → Vercel `studio` | linked by repo id, but **zero deployments ever** |
| `zooka-ais-agent` → Vercel | READY |
| `zekr-ai-quran-tafseer` → Vercel `zekr-ai` | READY, serves both Zekr domains |
| `royalharoon` → hosting | **not** a Vercel project in team `zooka-ai1`; hosting for royalharoon.com is not proven from the API |

## 9. Security posture

- **547+ open Dependabot advisories** across the account, of which **31 are critical**: `studio` 4,
  `zooka-ais-agent` 12, `nextjs-boilerplate` 8, `factory-erp-core` 4, and one each in
  `zekr-ai-quran-tafseer`, `royalharoon`, `royalalmarzooq-z`. `platform` carries 6 (4 medium, 2 low,
  **none critical**).
- Dependabot **security updates were switched on for every repository** during this audit, so the
  advisories now have a route to a fix PR. Merging hundreds of bumps is a separate, reviewed task;
  none was auto-merged.
- Secret scanning and push protection are enabled on `platform`. Other repositories were not
  individually verified for these two toggles.
- Branch protection exists on `platform` only. The other repositories are pushed to directly, which
  is why no protection was added to them without an owner decision.
- No personal mailbox is published: public copy and docs use info@zooka-ai.com, and the acceptance
  records keep their facts with the address masked.

## 10. Known CI failures and their causes

| Repository | Failure | Cause | State |
|---|---|---|---|
| `studio` | `CI` job `build-and-test (18)` | `npm ci` ERESOLVE: `@genkit-ai/next@1.20.0` peer `zod ^3.24.1` vs root `zod ^4.6.6`. Behind it, two source files are prose, so the build cannot pass even after the install is fixed | **open, documented** |
| `studio` | `CI`/`CodeQL` on `copilot/*` branches | `action_required`: workflow runs from Copilot branches need approval | open |
| `nextjs-with-supabase` | `npm_and_yarn … Update` | the Dependabot job itself failed, not the code | open, template repo |
| `supabase-swift` | `Release` | upstream fork's release workflow, unrelated to us | fork, leave |
| `platform` | two `gate` runs `action_required` on `fix/*` branches | approval gate on workflow runs from other agents' branches; `main` is green | expected |

Every other failing run in the account is a Dependabot bump that a reviewer has not merged yet, not
a broken pipeline.

## 11. How this registry is maintained

Regenerate the numbers with the GitHub API (repos → commits → check-runs → dependabot/alerts), the
Vercel API (`/v9/projects`, `/v9/projects/{id}/domains`, `/v6/deployments`) and the n8n API
(`/api/v1/workflows`). Update the date in the header whenever a row changes; a stale date is a bug.
