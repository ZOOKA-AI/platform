# Platform recovery coordination

The executing agent records ownership and dependencies in #344. This document does not supersede that registry. Keep changes in their reviewed PRs; do not combine stale branches or count their checks against another SHA.

| Work | Implementation / review | Evidence still required |
|---|---|---|
| Workspace channels (#269; supersedes #259) | #279, follow-up #355 | Exact-head PR gate, linked QA sender, scoped reply and one usage entry |
| Media engine readiness (#340) | #348 reconciles #343 and #345 | Preview edit/render and isolated voice sample; track runtime provisioning under #338 and #339 |
| Studio output and diagnostics (#341, #342) | Keep separate from readiness | Free executable provider and sanitized job-level failure evidence |
| Usage (#331) | Reuse existing atomic quota implementation | Exhausted free QA workspace: no invocation, second charge or cross-workspace effect |
| Outbound redirects | #352 | Independently review and verify; not a resolution of the separate SSRF alert |

Copilot implements; Claude reviews the exact candidate independently. Solas performs post-deployment QA only. No agent may infer a production alias, successful recovery test, or paid-service authorization from CI.

Use `node scripts/release/check-pr-gate.mjs 355` with read access to GitHub. It reports evidence for the PR gate only. A deployment status, successful manual dispatch or an approval request with zero jobs is not a PR gate pass. Verify the protected-branch rules and all other release gates separately.
