---
{"updated":"2026-12-21","claims":[{"evidence":["src/vault.ts","README.md"],"id":"token-only","type":"decision"}],"id":"token-only","kind":"decision","version":1,"sources":["src/vault.ts","README.md"],"tags":["secrets","vault"],"owner":"opencode-memory","scope":"repo","verified":"2026-12-21","title":"Support API keys and tokens only"}
---

# Support API keys and tokens only

Store one opaque value per record: an API key, a token, or a password. OAuth flows, account management, SSH keys, secure notes and environment bundles are out of scope.

The 2026-12-17 owner decisions (cards 29-30) widened the earlier tokens-only scope so a stored value could be typed into an https sign-in page in the in-app browser; on Desktop 2.6 that fill path is withdrawn (browser-fill-and-stay-unlocked). Values are delivered only by owner-approved fixed recipes (GitHub Actions dispatch or fixed command stdin) or revealed and copied by the owner in the Secrets panel.
