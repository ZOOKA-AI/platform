# Repository rename: `ZOOKA-AI/chatbot` → `ZOOKA-AI/platform`

**Date:** 2026-11-30
**Reason:** the software is a platform (chat, agents, automation, studio, integrations,
workspaces, billing), not a chat window. The old name described the first version and
understated what is shipped.

## What was checked before the rename

| Reference | Where | Handled |
|---|---|---|
| Public links in the app | footer, developer page, social page, support content, social registry | rewritten to the new path |
| Worker GitHub allowlist | `lib/agents/worker-tools/github-inspect.ts` | accepts **both** names, because GitHub redirects the old one and a queued run may carry either |
| Android app download | `lib/live/native-bridge.ts` and its test | rewritten; release assets follow the rename |
| Package metadata | `package.json` | real name, description, repository, homepage, bugs, Apache-2.0 |
| Notices | `NOTICE`, `README.md` | rewritten |
| Workflow comment | `.github/workflows/android.yml` | left as a comment; the push token has no `workflow` scope, so the file was not touched |
| Vercel | project `chatbot`, team `zooka-ai1` | linked by `repoId`, not by name, so it followed the rename; no project, domain or database change was needed |
| Branch protection | `main` | unchanged: the required context stays `Vercel – chatbot`, because the Vercel project keeps its name (owner instruction) and the check context follows the project, not the repository |

## What was not changed

Project name in Vercel, domains (`zooka-ai.com`, `platform.zooka-ai.com`), database, environment
variables, secrets, and the product name users see, which stays **ZOOKA-AI**.

## Verification

- `tsc --noEmit` clean; the affected suites pass (64 tests across six files).
- The rename PR merged with a green gate (secret scan, migration safety, TypeScript, build, unit
  and integration suites, tenant runtime path, evidence guard).
- Production deployment on the rename commit reached READY and `zooka-ai.com` renders the new
  repository path.
- A push after the rename is the real proof that CI and the Vercel check still attach to the
  renamed repository.

## Rollback

Renaming back is one API call and needs no code change: the app links, the worker allowlist and
`package.json` are the only places that carry the name, and the allowlist keeps the old value.
