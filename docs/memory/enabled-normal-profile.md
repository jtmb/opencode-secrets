---
{"updated":"2026-12-21","claims":[{"evidence":["src/isolation.ts","SECURITY.md","docs/TESTING.md"],"id":"enabled-normal-profile","type":"decision"}],"id":"enabled-normal-profile","kind":"decision","version":1,"sources":["src/isolation.ts","SECURITY.md","docs/TESTING.md"],"tags":["secrets","vault","activation"],"owner":"opencode-memory","scope":"repo","verified":"2026-12-21","title":"Enable the vault when Secrets is active"}
---

# Enable the vault when Secrets is active

On 2026-11-23, the owner chose to enable Secrets in the normal OpenCode profile
instead of keeping it test-only. On 2026-11-24, the owner clarified that Secrets
should start automatically when the plugin is active, including at harness
startup. Startup does not unlock the vault or bypass passphrase entry.

- `resolveProfile` uses the per-user `vaultDirectory()` when
  `OPENCODE_SECRETS_ISOLATED_PROFILE` is unset; an absolute
  `OPENCODE_SECRETS_DIR` overrides the location.
- A test opt-in that does not validate completely leaves the plugin inert; it
  never falls back to the real vault.
- The Desktop 2.6 window half (`gui/plugin.toml`, `gui/lib/state.js`) checks
  status on activation with the same bounded, read-only retry through
  `fetchStatus`; it never changes which vault the server selects.
