---
{"updated":"2026-12-20","claims":[{"evidence":["src/crypto.ts","src/vault.ts"],"id":"passphrase-vault","type":"decision"}],"id":"passphrase-vault","kind":"decision","version":1,"sources":["src/crypto.ts","src/vault.ts"],"tags":["secrets","vault"],"owner":"opencode-memory","scope":"repo","verified":"2026-12-20","title":"Use a local passphrase vault"}
---

# Use a local passphrase vault

Use an encrypted local vault whose key is derived from a required passphrase (scrypt), not an OS-keychain-managed vault key or an optional password. The user unlocks it with the passphrase; there is no passphrase recovery.

Since 2026-12-20 (Desktop 2.6 migration, card 12.5) the passphrase may also be kept through the host `Secrets` service in the OS keychain (plugin key `remembered-unlock`) so the panel can auto-unlock once per window start; forgetting it, resetting the vault, changing the passphrase or turning the option off returns to an explicit unlock (see browser-fill-and-stay-unlocked).
