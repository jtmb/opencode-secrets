---
{"version":1,"owner":"opencode-memory","scope":"repo","id":"settings-security-buttons","title":"Vault actions are labelled buttons in a Security card, not a menu","tags":["secrets","settings","gui","desktop-2.6","visual-design"],"kind":"decision","updated":"2026-12-21","verified":"2026-12-21","sources":["gui/lib/views.js","tests/gui-page.test.mjs","README.md"],"origin":"tested-lesson","review":{"basis":"tested-lesson","reference":"2.6.5 capture showed an unlabelled Vault actions menu beside Save; the 2026-12-21 visual pass replaced it with named Security rows; npm run verify exit 0 in plugins/secrets","reviewedAt":"2026-12-21"},"claims":[{"id":"security-card-buttons","type":"tested-lesson","status":"active","evidence":["gui/lib/views.js","tests/gui-page.test.mjs"],"review":{"basis":"tested-lesson","reference":"gui-page.test.mjs settings case drives change-passphrase, forget-unlock and reset-vault","reviewedAt":"2026-12-21"}},{"id":"reset-ghost-typed-confirmation","type":"tested-lesson","status":"active","evidence":["gui/lib/views.js","tests/gui-page.test.mjs"],"review":{"basis":"tested-lesson","reference":"Reset vault is a ghost button and gui-page.test.mjs asserts the typed RESET VAULT confirmation","reviewedAt":"2026-12-21"}},{"id":"sub-screens-hide-tabs","type":"observation","status":"active","evidence":["gui/lib/views.js"],"review":{"basis":"observed-result","reference":"views.js bodyView: a selected secret, recipes or new form is a sub-screen with a Back arrow","reviewedAt":"2026-12-21"}},{"id":"search-hidden-on-empty-vault","type":"observation","status":"active","evidence":["gui/lib/views.js"],"review":{"basis":"observed-result","reference":"views.js catalogView: the search field is omitted while the vault is empty and no query is typed","reviewedAt":"2026-12-21"}}]}
---

# Vault actions are labelled buttons in a Security card, not a menu

Decision (2026-12-21 visual pass): in Settings, the vault actions are labelled rows in a
**Security** card instead of a hamburger `Menu.OpenAsync` menu:

- **Master passphrase** row with a neutral **Change…** button.
- **Saved unlock** row with a neutral **Forget** button.
- **Reset vault** row with a ghost **Reset…** button that still runs the typed
  confirmation flow (type `RESET VAULT` exactly).

The menu was an unlabelled stray control beside Save in the 2.6.5 capture. The card names
each action, and the destructive one stays de-emphasised and confirmed.

From the same pass: sub-screens (secret detail, build recipes, new secret) hide the tab
strip and get a Back arrow; the search box is hidden while the vault is empty.

Verified with `npm run verify` in `plugins/secrets` (exit 0).
