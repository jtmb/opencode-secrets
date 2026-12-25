# Set up opencode-secrets

This is the executable checklist for an agent. The plugin needs no account, key
or credential to install, but the vault passphrase is the owner's alone: the
agent must never create it, read it or store it.

On Arch or Ubuntu, follow [Linux setup](#linux-setup-arch-and-ubuntu) instead
of the generic checklist.

## What this changes

| Change | Where |
| --- | --- |
| Installs dependencies | `plugins/secrets/node_modules`, the lockfile unchanged |
| Ships the Desktop 2.6 window half | `plugins/secrets/gui/plugin.toml` and `gui/**` (Psychoscript; no build step) |
| Adds one plugin entry | `~/.config/opencode/opencode.jsonc` |
| Restarts the background service | the running OpenCode install |
| Creates the encrypted vault at first use, with the owner's passphrase | `%LOCALAPPDATA%\opencode-secrets` (Windows), or the per-user data directory named in [SECURITY.md](SECURITY.md) |

The plugin registers no Settings page. Its vault, policies and recipe runs live
in the **Secrets** side panel and in the agent tools (`list`, `run`, `request`; `fill` returns `unavailable` on Desktop 2.6).
Recipes are either a fixed GitHub Actions dispatch or an owner-configured fixed command on the vault's own machine.

## Prerequisites

| Requirement | Check | Expected |
| --- | --- | --- |
| OpenCode Desktop 2.6 or newer (checked on 2.6.5) with a plugin-capable host | **Settings → About** | 2.6.5 |
| Node.js 22.12 or newer | `node --version` | `v22.12.0` or newer |
| npm | `npm --version` | a version prints |
| Bun, fetched by `npx` (Node 20 or newer provides `npx`) | `npx --yes bun --version` | a version prints |

On a Windows UNC checkout, follow the extra steps in
[docs/TESTING.md](docs/TESTING.md#windows-unc-checkouts) first.

`npx --yes bun` fetches Bun when it is not installed; no global Bun is required.

## 1. Inspect (read-only)

```sh
git -C plugins/secrets status --porcelain
```

Expected: clean. Read the config for an existing `secrets` entry. Check whether
the vault directory already exists; if it does, the owner already has a vault and
setup must not create or reset one.

## 2. Dry run (no writes)

1. Show the owner the entry:

   ```jsonc
   { "package": "./plugins/secrets" }
   ```

2. Back up the config:
   `cp ~/.config/opencode/opencode.jsonc ~/.config/opencode/opencode.jsonc.bak`
   (Windows: `Copy-Item`).

3. Install, type-check and test without loading the plugin:

   ```sh
   cd plugins/secrets
   npx --yes bun install --frozen-lockfile
   npm run verify
   ```

Expected: the lockfile is unchanged and each check passes: the compiled GUI core is current, the type check exits 0,
the unit/server tests pass and the host-stub GUI tests pass.

## 3. Apply

There is no build step on Desktop 2.6: the window half loads from `gui/plugin.toml` and `gui/**` (compiled core
`gui/lib/core.js` is checked in). Merge the entry into the existing `plugins` array. For Linux, use the reload
steps under [Linux setup](#linux-setup-arch-and-ubuntu) instead of restarting.
On Windows:

```powershell
& "$env:LOCALAPPDATA\Programs\ai.opencode.desktop\opencode-cli.exe" service restart
```

On macOS run `opencode service restart`.

Then hand the vault to the owner:

1. Ask the owner to open the **Secrets** tab and create the vault with their own
   passphrase. Do not set, view or record it.
2. Ask the owner to add credentials and recipes themselves (a GitHub Actions
   recipe or a fixed **Command** recipe). An agent may read the list of recipe
   names, never the values.

## 4. Verify

```sh
npm run verify
```

Expected: exit 0. The suites use disposable profiles or the host stub; they do
not touch the owner's vault.

In the running app:

- The **Secrets** tab opens in the session side panel, from the sidebar header **Secrets** button, or
  from the panel **+** menu on a narrow window.
- The vault unlocks with the owner's passphrase.
- `secrets.list` returns recipe names only. `secrets.run` follows the credential's
  Ask/Always allow/Deny policy, and a fixed command recipe runs only on this
  machine. `secrets.fill` returns `unavailable` on Desktop 2.6.

## 5. Roll back

1. Remove the entry (or restore the config from the backup) and restart.
2. Delete the vault directory only if the owner explicitly wants the vault and
   every stored credential destroyed. There is no passphrase recovery, so this is
   irreversible.

## Linux setup (Arch and Ubuntu)

1. **Prerequisites.** On an up-to-date Arch system, use `sudo pacman -S --needed git nodejs npm`.
   On Ubuntu, use `sudo apt update` then `sudo apt install git nodejs npm`.
   Check `git --version`, `node --version`, `npm --version`, and
   `npx --yes bun --version`. Use Node.js 24 LTS if the distro package does
   not meet the build minimum of 22.12; see [Node.js downloads](https://nodejs.org/en/download).
   Install the [OpenCode V2 CLI and Linux Desktop](https://opencode.ai/docs/)
   (Ubuntu `.deb` or Arch AppImage for your architecture). Check
   `opencode --version` and **Settings → About**; this guide targets Desktop 2.6 (checked on 2.6.5).
2. **Build before enabling.** From the authorized private checkout
   (`plugins/secrets` in the monorepo), run:

   ```sh
   npx --yes bun install --frozen-lockfile
   npm run verify
   ```

   Expect exit 0 and an unchanged lockfile. The checks do not open Desktop or use a real vault.
3. **Configure once.** Check for an existing vault or registration; do not reset
   either. [OpenCode V2](https://opencode.ai/docs/plugins) automatically
   discovers packages in `$XDG_CONFIG_HOME/opencode/plugins/` (default
   `~/.config/opencode/plugins/`). If the checkout is elsewhere, privately back
   up the existing global `opencode.json(c)` and merge one directory entry into
   `plugins`. For example, `"./local-plugins/secrets"` refers to a directory
   relative to the config file. Do not both auto-discover and add an entry.
4. **Reload and check.** If not already reloaded, warn first: the reload
   rebuilds every loaded location and can cancel other chats' pending
   permissions or forms.

   ```sh
   opencode api post /api/location/reload
   opencode plugin list
   ```

   Expect HTTP 204 on reload and one `opencode-secrets` entry. Read back the
   registration even on a reload error. Announce and use `opencode service restart`
   only if reload did not pick up local server code and a restart is needed;
   then check the list again. In Desktop on the local server, verify the
   **Secrets** side tab opens (use **More…** if the window is narrow). No real
   token or recipe run is needed to check installation.
5. **Vault ownership.** Secrets uses an encrypted local passphrase vault, not
   GNOME Keyring, KWallet, or another OS keyring. Its Linux directory is
   `$XDG_DATA_HOME/opencode-secrets` or `~/.local/share/opencode-secrets`, unless
   the server has an absolute `OPENCODE_SECRETS_DIR` override. Only the owner
   creates or unlocks a vault in the panel and enters tokens, if they choose.
   Do not read, collect or pass any values through setup, a shell or chat.
   Leave recipes and integrations untouched.
6. **Rollback.** Remove only the entry added above, or move the auto-discovered
   checkout or link outside `plugins/`. Reload with the same warning and
   confirm the plugin is absent. Leave the vault and backups in place; removing
   the plugin does not need to destroy credentials.

**Limit:** the build and stub tests do not verify the packaged Linux Desktop
panel, vault unlock, or recipe execution on Arch or Ubuntu. There is no keyring
backend to configure or test.

## What this does not do

- It does not create, read, rotate or recover the vault passphrase.
- It does not support OAuth, SSH keys, import or sync; remembered unlock uses the
  host Secrets service (OS keychain) and browser password fills are withdrawn on
  Desktop 2.6.
- It does not pass a secret value to an agent shell: agents request a named recipe.
  An owner-configured fixed command recipe receives the value only on stdin on
  the vault's own machine; there is no remote node target in this version.
- It does not register a Settings page; all controls are in the panel.
