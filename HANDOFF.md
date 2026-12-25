# Secrets handoff

Status: **Desktop 2.6 migration delivered 2026-12-20 (card 12.5 `mxs4ftn4-36-8kj8j3`); owner-approved fixed
command recipes delivered 2026-12-20 (card `mxvjaiuk-t-1qyx72`, plan `~/.opencode/plan/vf-secrets-command-recipes.md`)**.

## Done in the 2.6 migration

- Window half is a Psychoscript GUI: `gui/plugin.toml` (contract 1.21, capabilities `server-write`, `secrets`),
  `gui/init.js`, `gui/lib/{core,state,ui,views,rpc}.js`. `package.json` exports `./gui-experimental` as
  `./gui/plugin.toml`. Legacy `src/gui.tsx`, `src/views/`, `src/gui.css`, `src/main.ts`, `src/remember-main.ts`,
  `src/fill-ipc.ts`, `src/fill-main.ts`, `src/sidebar-entry.tsx`, `src/sidebar-place.ts`, `dist/gui-experimental.cjs`,
  `vite.config.ts`, `scripts/toolchain.mjs`, `tests/check-gui-bundle.mjs` and the SolidJS/happy-dom dev dependencies
  were removed.
- The remembered unlock uses the host `Secrets` service key `remembered-unlock`; a 2.5 Electron `safeStorage` unlock
  is not migrated (unlock once with the switch on).
- Browser password fills are withdrawn on 2.6 (migration plan Q3 default): no fill UI/queue/main half, and
  `secrets.fill` returns `unavailable`.
- `src/validation.ts` `siteOrigin` is URL-global-free for the Psychoscript sandbox.
- Desktop 2.6.5 off-screen captures: 13 states x dark/light (card 12.5). Evidence and vision review:
  `docs/planning/evidence/vf-12-5-remaining-2-6-20261218/sec-secrets/`; differences in `docs/GUI-2.6.md`.

## Fixed command recipes (card `mxvjaiuk-t-1qyx72`, 2026-12-20)

- `src/recipes.ts` exports `Recipe`/`BuildRecipe`/`CommandRecipe`, `parseRecipe` for both kinds and `commandLine`;
  `src/command.ts` runs a fixed command with `spawn` (`shell: false`, `windowsHide: true`), lease bytes only on stdin
  (optional newline for `sudo -S`), 16 KiB bounded output with exact value and JSON-escaped value redaction, 300 s
  default timeout (600 s cap), abort/lock kill, and fixed statuses (`exited` with exitCode/output, `cancelled`,
  `timed_out`, `unavailable`). `src/vault.ts`/`src/management.ts` store and authorize both kinds; `src/rpc.ts` uses an
  `anyOf` recipe schema and adds optional `args`/`newline` on approval requests; `src/tools.ts` branches on kind,
  builds the exact approval target and records audit metadata only; `src/server.ts` wires `runCommand`.
- GUI: `gui/lib/state.js` and `gui/lib/views.js` add the Kind select and command/args/cwd/newline fields, exact-target
  confirm text, command list rows and approval display; `src/gui-core.ts` exports `commandLine`; compiled core rebuilt.
- Docs and security: `README.md`, `SECURITY.md` (Owner-approved fixed command recipes), `setup.md`, `docs/GUI-2.6.md`,
  `docs/TESTING.md`, `docs/ARCHITECTURE.md`; memory notes `owner-approved-command-recipes` (supersedes
  `trusted-build-recipes` for fixed owner-approved command recipes only) and updated `trusted-build-recipes`.
- **Limit:** command recipes run on the machine hosting the vault server; no remote Swarm node target exists in v1.
- Checks: `npm run verify` exit 0 - core current, typecheck 0, 195 bun tests in 16 files, 19 host-stub GUI tests.
  Off-screen Desktop 2.6.5 captures: 6 command states (recipe list, form, approval; dark + light) reviewed with vision.
  Evidence: `docs/planning/evidence/vf-secrets-command-recipes-20261220/`.

## Next

- Remaining card 12.5 epic plugins (Assistant, scheduled, provider-fallback, adapt group, ghost, tui-voice, memory-atlas,
  shared test tooling/legacy assistant copy), Swarm 06.8/06.9, hooks `mxt1j7i4`, Automations parity `mxt1nwzh`, release
  `mxrzstx7-j-824xjo`.
- Card 09 (`mxrzsz1a-p-svv4e4`) item 4 still needs either the owner adding the admin password to a vault on a machine
  where the fixed install command can run, or a later reviewed remote-node delivery design; the v1 command runner is
  local-only. Rehearsal and pending .deb verification are done
  (`docs/planning/evidence/vf-09-opencode-2-6-20261220/`). Nothing was changed on another machine.
