# Secrets on OpenCode Desktop 2.6

Card 12.5 (`mxs4ftn4-36-8kj8j3`), 2026-12-20. The window half is a Psychoscript plugin: `gui/plugin.toml`
(contract 1.21, capabilities `server-write`, `secrets`), `gui/init.js` (contributions) and
`gui/lib/{core,state,ui,views,rpc}.js`. `gui/lib/core.js` is compiled from `src/gui-core.ts`; the pure modules
(`validation`, `view-state`, `secret-view-state`, `settings-state`, `recipes`) are the same TypeScript files the
legacy views imported. `package.json` exports `./gui-experimental` as `./gui/plugin.toml`. There is no build step for
the window half and no SolidJS, Vite GUI bundle, Electron main process or Desktop IPC.

## Host services and their legacy equivalents

| Legacy 2.5 | 2.6 |
| --- | --- |
| `ctx.client.rpc` | `Server.RpcAsync` (`Server.RpcAsync("opencode-secrets.vault", method, input, { directory })`) |
| RPC events | `Server.OnEvent("rpc.opencode-secrets.vault.<event>", { server: "local" })` |
| `ctx.stores.ui` | `Store.Value("ui", { tab: "secrets" })` |
| Electron `safeStorage` main-process store (`SecretsUnlock`) | Host `Secrets` service: `Available()`, `GetAsync`, `SetAsync`, `DeleteAsync`, key `remembered-unlock` |
| `document.visibilityState` / `document` sidebar entry | Panel `active` prop; manifest `AddPanel` plus the `sidebar.section` slot (`Layout.TogglePanel`) |
| `ctx.layout.open` | `Layout.OpenPanel("main", { sessionId })`; the no-session dialog uses `Dialog.Open("no-session")` |
| `ctx.dialogs.confirm`/`prompt` | `Dialog.ConfirmAsync`/`Dialog.PromptAsync`; reveal, copy and change-passphrase use host `AddDialog` dialogs |
| `ctx.menu` | `Menu.OpenAsync({ anchorKey, label, items })` |
| `ctx.tabs.open` | `Tabs.Open({ sessionId, server: "local", focus: true })` (the 2.5 `sidecar` key maps to `local` on 2.6) |
| `ctx.toast` | `Toast.Show({ title, description?, variant?, actions? })` |

## Stated differences

- **Browser password fills are withdrawn (migration plan Q3 default).** `BrowserTab.DevtoolsAsync` has no confirmed
  way to type into a page (`Input.insertText` is not in the 2.6 contract), so there is no fill queue, no fill UI and
  no main-process fill service; `secrets.fill` stays registered and returns `unavailable` without touching the vault.
  Trusted sign-in sites are still shown on existing credentials' detail rows but cannot be edited; the server keeps
  marking them out of scope. The legacy `fill-main.ts` page script and `main.ts` `webContents` path were removed.
  The token-gated `pendingFills`/`claimFill`/`finishFill` RPC methods stay registered for 2.5 state compatibility,
  but without a fill service nothing queues into them.
- **Remembered unlock** uses the host `Secrets` service in the OS keychain; a 2.5 Electron `safeStorage` saved unlock
  is not carried over. Unlock once with **Keep unlocked after restarts on this computer** on to save it again.
- **Topbar header slot** shows only the lock icon and, when unlocked with count > 0, the numeric count; the legacy
  text "Secrets — Locked" / "Secrets — n" is now the hover `help` and `label`. The sidebar entry is the
  **Secrets** row below Automations. Drag its right-hand arrows to reorder it among installed plugin rows.
- **Header and layout (visual-standard pass, 2026-12-21):** one header bar, as in Kanban: a back arrow on
  sub-screens (secret detail, new secret, build recipes, which also hide the tabs), a strong title over a status line
  with a policy-coloured dot, icon-only actions with hover labels (Build recipes, Refresh activity, Lock vault) and one
  contrast `+ New secret` / `+ New recipe`. Catalog rows are focusable frames (hover fill, Enter opens) with a policy
  dot; detail and recipes use filled cards. Requests have their own tab, shown first while one waits: the destination
   is the largest text, nothing is shortened, and Approve once and Deny look the same. The Settings tab uses its own wrapping label/control rows in a
  card instead of the host's page-width `settingsList`, which clipped its value column in a 560 px side panel on
  Desktop 2.6.5. Change passphrase, Forget saved unlock and Reset vault are labelled buttons in a **Security** card,
  not a menu. An empty vault hides the search box. Renders and the vision checklist:
  `docs/planning/evidence/vf-12-5-remaining-2-6-20261218/visual-standard/secrets/` at the monorepo root.
- **Command recipes** (card `mxvjaiuk-t-1qyx72`): the Build recipes form adds a **Kind** select (GitHub Actions /
  Command). Command shows an absolute executable, a JSON argument list, an existing absolute working directory and an
  "Append a newline to stdin" switch; form and list text use `grow: 1, minW: 0` so hints and long command lines wrap
  inside the side panel. The recipe list and the Requests tab show the exact command and arguments, working
  directory and newline flag (approval requests add optional `args` and `newline` fields; existing fields stay).
- **`siteOrigin`** (`src/validation.ts`) validates without the `URL` global (absent from the Psychoscript sandbox):
  lowercase `https://` host with optional canonical port other than 443, no trailing slash.
- **Status/list polling:** status 1 s, list + pending approvals 2.5 s; draws are suppressed when the status is
  unchanged. Startup `rpc.unavailable` retries keep the legacy backoff through `fetchStatus` with `task.delay`.
- **Trusted sign-in site editing** was removed with fill; `sites` stays in `CredentialInput`/metadata for compatibility
  with existing vault records and the server's policy code.
