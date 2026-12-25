---
{"version":1,"owner":"opencode-memory","scope":"repo","id":"browser-fill-and-stay-unlocked","title":"Browser password fills are withdrawn on Desktop 2.6, and the remembered unlock uses the host Secrets service","tags":["secrets","vault","browser","card-29","card-30"],"kind":"decision","updated":"2026-12-21","verified":"2026-12-21","sources":["gui/lib/state.js","gui/init.js","src/tools.ts","src/vault.ts","src/fills.ts","src/server.ts","SECURITY.md","docs/GUI-2.6.md"]}
---

# Browser password fills are withdrawn on Desktop 2.6, and the remembered unlock uses the host Secrets service

- **Owner decisions (2026-12-17):** browser sign-in fills on any https site (asked per new site) and staying unlocked across restarts. On 2026-12-20 the Desktop 2.6 migration (card 12.5, plan Q3 default) withdrew browser password fills: the 2.6 plugin API has no confirmed way to type into a page (`BrowserTab.DevtoolsAsync` does not document `Input.insertText`).
- **Fill now:** no fill queue, no fill UI, no Electron main-process half or IPC. The `fill` tool stays registered and returns `unavailable` because `src/server.ts` wires no fill service; existing "trusted sign-in sites" metadata stays on old credentials but is unused. Copy or reveal a value in the panel instead. The 2026-12-17 owner choice was widened for 2.6 by this withdrawal.
- **Stay unlocked:** the passphrase is kept through the host `Secrets` service (`Available`/`GetAsync`/`SetAsync`/`DeleteAsync`, plugin key `remembered-unlock`) in the OS keychain, and the panel unlocks with it once per window start. Forget, reset, changing the passphrase or turning the switch off updates it. A 2.5 Electron `safeStorage` saved unlock is not migrated: unlock once with the switch on.
- **Legacy lessons kept for history:** a location reload reuses cached imports; Desktop main-process changes need an app restart; the 2.6 window half is Psychoscript and needs no main process.
