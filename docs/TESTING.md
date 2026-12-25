# Testing Secrets

Run from `plugins/secrets` (Node.js 22.12+ and npm; Bun is fetched by `npx` when it is not installed):

```sh
npx --yes bun install --frozen-lockfile
npm run verify
```

`npm run verify` exits 0 when each of these passes:

- `node scripts/build-gui-core.mjs --check` — `gui/lib/core.js` is current for `src/gui-core.ts` and the pure view
  modules it re-exports. Rebuild with `node scripts/build-gui-core.mjs`; never hand-edit `gui/lib/core.js`.
- `node scripts/typecheck.mjs` — TypeScript no-emit check of `src/`.
- `bun test src` — unit and server tests: vault, crypto, policies, redaction, recipes, the fixed command runner,
  approvals, management, isolation, fill queue, RPC, view state and server tools (16 files, 196 tests).
- `node --import ./tests/ui-props-guard.mjs --test tests/gui-page.test.mjs` — 23 host-stub tests of the Psychoscript
  window half (`gui/init.js`, `gui/lib/*`). Every tree a test reads is checked against `tests/ui-props.json` (the
  contract 1.22 `ui.*` prop schema). Synthetic data only; the tests assert no passphrase, secret value or token
  reaches a drawn tree, toast or log.

`tests/psychoscript-host.cjs`, `ui-props-guard.mjs` and `ui-props.json` are vendored copies of the shared host stub
in `scripts/psychoscript-host-stub/`. The manifest is `gui/plugin.toml` (contract 1.21, capabilities `server-write`
and `secrets`); `package.json` exports `./gui-experimental` as `./gui/plugin.toml`.

The server half runs on 2.6 with browser fills withdrawn: `src/server.ts` no longer wires a fill service, so the
`secrets.fill` tool returns `unavailable`; the fill queue management RPC methods stay for compatibility and tests.
Remembered unlock moved to the window's host `Secrets` service (`Available`/`GetAsync`/`SetAsync`/`DeleteAsync`, key
`remembered-unlock`) and is tested in `tests/gui-page.test.mjs`. Owner-approved fixed command recipes run through
`src/command.ts` (`spawn` with `shell: false`, value on stdin only, bounded redacted output, timeout/abort) and
`src/server.ts` wires that runner into the `secrets.run` tool; their tests use synthetic local scripts, never a real
secret or target machine.

## Off-screen Desktop captures (Windows)

Checked on Desktop 2.6.6. The harness copies `gui/` into a temp folder, replaces only the `Server` and `Secrets`
service lines with made-up stand-ins and opens the real panel through `opencode-secrets.open` in a scratch
`RUNE_DIRS_ROOT` profile; it never shows a window, reads the owner's profile, unlocks a real vault or uses the network.

```powershell
$env:SECRETS_OFFSCREEN_EXE = "$env:LOCALAPPDATA\Programs\ai.opencode.desktop\opencode-desktop.exe"
node tests/panel-appearance.mjs <out dir> locked:dark populated:light
```

States: `locked`, `create`, `populated`, `empty`, `narrow`, `detail`, `new`, `recipes`, `activity`, `settings`,
`approvals`, `approvals-notice`, `error`, `loading`, `command-recipe`, `command-form`, `command-approval` (the command states also have
`-narrow` variants at 820x800), `long-approval-narrow` (a request whose command and folder have no spaces), `edit` and `replace` (the secret detail's edit and replace-value modes), `confirm`
(the Reveal passphrase dialog), `change` (the Change passphrase dialog), and the hover states `lockHover`,
`recipesHover` and `menuHover`, which move a synthetic pointer (never the system pointer) over a header icon; theme
`dark` (default) or `light`. The harness pins the reviewed Desktop 2.6.6 executable and library hashes, writes
`<state>-<theme>.png`, and fails unless the drawn tree contains the state's expected text and no `Stopped drawing`;
a hover state fails unless the host draws that icon's tooltip, because the accessible label alone is always in the tree. `SECRETS_TREE_DIR`, `SECRETS_KEEP_ROOT`
and `SECRETS_DEBUG` keep trees, the scratch folder or host output. The card 12.5 captures and the vision review are in
`docs/planning/evidence/vf-12-5-remaining-2-6-20261218/sec-secrets/`; the command recipe form/list/approval captures
are in `docs/planning/evidence/vf-secrets-command-recipes-20261220/captures/`. The 2026-12-21 visual-standard pass (Kanban vocabulary: strong titles, weak meta, one header bar with icon
actions, filled cards, labelled Security buttons instead of a menu) and its vision checklist are in
`docs/planning/evidence/vf-12-5-remaining-2-6-20261218/visual-standard/secrets/`; README images were scaled from
those captures (`demo.gif` from locked -> populated -> detail -> command-recipe -> populated).

## Disposable-profile acceptance

- `OPENCODE_SECRETS_ISOLATED_PROFILE` and `OPENCODE_TEST_HOME` isolate vault tests; validation must pass and the
  plugin never falls back to the owner's vault. Never point test profiles at a real vault.
- Tool tests use the in-process transport seam and a synthetic provider/session; assert the fixed origin, destination
  and authorization header without printing the header. Never send a real GitHub dispatch.
- Use synthetic values only; a skipped required check or a canary hit fails the test run.
