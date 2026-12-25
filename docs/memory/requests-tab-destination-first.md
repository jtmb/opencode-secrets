---
{"version":1,"owner":"opencode-memory","scope":"repo","id":"requests-tab-destination-first","title":"Requests to use a secret have their own tab and lead with the destination","tags":["secrets","approvals","design","card-13"],"kind":"decision","updated":"2026-12-21","verified":"2026-12-21","sources":["gui/lib/views.js","tests/gui-page.test.mjs","README.md","src/recipes.ts"]}
---

# Requests to use a secret have their own tab and lead with the destination

The owner accepted the audit drawing on 2026-12-21 ("Accept all", comment mxy13mdu-1h-v4re0a on card mxwlnwwm-5-hueh2t; delivered by card mxwlspog-y-gmqo17).

- **Where it goes comes first.** The destination (repository, or the full command and its working directory) is the largest text in a request. Recipe revision, project, agent, chat, secret version and expiry follow, never shortened. A value with an unbroken part over 24 characters is drawn as a wrapping code block, because plain plugin text on Desktop 2.6.6 only wraps between words and would run off the edge.
- **Refusing is as easy as approving.** Approve once and Deny look the same. Do not make Approve the filled button again.
- **Creating a secret does not compete.** New secret is absent on the Requests tab and neutral in the list while a request waits. The list only points to the tab.
- **The tab is temporary.** It appears first while a request waits, stays while open, and is never saved as the last tab.
- **Hidden characters are written out.** Controls, bidirectional marks, zero-width and line separators in a command, argument or folder show as \u{...} (`visibleText` in src/recipes.ts), so an approval can never read differently from what runs.
- **An expired request says so.** It leaves the server's list by itself, so the tab states that it expired and the secret was not used.
