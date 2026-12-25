---
{"updated":"2026-12-21","claims":[{"evidence":["src/recipes.ts","src/server.ts","SECURITY.md"],"id":"trusted-build-recipes","type":"decision","status":"superseded","supersededBy":"owner-approved-command-recipes#owner-approved-command-recipes"}],"id":"trusted-build-recipes","kind":"decision","version":1,"sources":["src/recipes.ts","src/server.ts","SECURITY.md"],"tags":["secrets","vault"],"owner":"opencode-memory","scope":"repo","verified":"2026-12-21","title":"Use fixed trusted build recipes, never credential-bearing shells"}
---

# Use fixed trusted build recipes, never credential-bearing shells

Agents request only a recipe ID. The owner binds the credential, destination and ref. The fixed GitHub Actions dispatch adapter puts the value only in the authorized HTTPS header, rejects redirects, and returns a bounded result. No secrets in agent commands, process environment, argv or files.

Earlier routes (agent shell delivery via environment variables; a dedicated tool instead of global shell injection) were replaced by this rule and are archived under their lifecycle records. Neither authorizes current use; no shell path receives a value.

Superseded 2026-12-20 for owner-configured fixed command recipes by `owner-approved-command-recipes` (a fixed absolute executable can receive the value only on its stdin, with no shell, no argv/environment/file delivery and no remote node target). Agent shell, environment, argv and file delivery stays forbidden.

Desktop 2.6 migration (2026-12-20): `src/server.ts` wires no browser-fill service, so `secrets.fill` returns `unavailable`; `dispatchBuild` was the only value-delivery route until owner-approved fixed command recipes were added.

Evidence: SECURITY.md; `src/server.ts` wires `dispatchBuild` as the GitHub adapter and `runCommand` as the fixed command adapter.
