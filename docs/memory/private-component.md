---
{"updated":"2026-12-20","claims":[{"evidence":["package.json","docs/PORTING.md"],"id":"private-component","type":"decision"}],"id":"private-component","kind":"decision","version":1,"sources":["package.json","docs/PORTING.md"],"tags":["secrets","vault"],"owner":"opencode-memory","scope":"repo","verified":"2026-12-20","title":"Keep a separate private Secrets component upstream"}
---

# Keep a separate private Secrets component upstream

The owner chose plugins/secrets in the monorepo and a separate private upstream at jtmb/opencode-secrets. This records the choice, not proof that the upstream was created or pushed. The 2.6 migration kept the component's public `./gui-experimental` export (now `./gui/plugin.toml`) and its server half intact.
