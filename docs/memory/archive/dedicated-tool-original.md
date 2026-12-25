---
{"updated":"2026-11-22","claims":[{"evidence":["docs/ARCHITECTURE.md","SECURITY.md"],"id":"dedicated-tool-original","type":"decision"}],"id":"dedicated-tool-original","kind":"decision","version":1,"sources":["docs/ARCHITECTURE.md","SECURITY.md"],"tags":["secrets","vault"],"owner":"opencode-memory","scope":"repo","verified":"2026-11-23","title":"Initial dedicated tool over global shell injection (superseded)"}
---

# Initial dedicated tool over global shell injection (superseded)

The original plan routed environment injection through secrets_run, never shell.create.before. The owner later replaced environment injection with fixed recipes; no shell path now receives a value.
