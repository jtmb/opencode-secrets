<!-- plugin-readme: v1 ui -->
<p align="center"><img src="assets/splice.png" width="224" height="224" alt="Splice, the house mascot: an ink-drawn cyborg with a cable braid and red accents"></p>
<h1 align="center">Secrets</h1>
<p align="center">A local, passphrase-encrypted vault for the credentials your build recipes need.</p>
<p align="center"><a href="#installation">Installation</a> · <a href="setup.md">Setup guide</a> · <a href="#features">Features</a> · <a href="#documentation">Documentation</a></p>
<p align="center"><img src="assets/readme/hero.png" width="800" alt="OpenCode Desktop 2.6.6 with the unlocked Secrets side panel in a throwaway profile: Secrets over 2 saved, a Build recipes icon button, a Lock vault icon button and a New secret button, and made-up secrets Deploy token (NPM_TOKEN, Always allow, All projects) and GitHub password (GITHUB_PASSWORD, Ask each time, Project limited), values hidden"></p>

---

Secrets is an OpenCode Desktop side panel for a local, passphrase-encrypted
API-key and token vault. Credentials can be restricted to projects and assigned
an Ask, Always allow, or Deny policy. Agents request named recipes, not
secret values.

The vault and its agent tools (`secrets.list`, `secrets.run`,
`secrets.request`, and `secrets.fill`, which returns `unavailable` on Desktop 2.6
because browser password fills are withdrawn) load in your normal profile. The vault is stored in a
per-user directory (see [SECURITY.md](SECURITY.md)); on Windows that is
`%LOCALAPPDATA%\opencode-secrets`. Create the vault from the panel with your
own passphrase. There is no passphrase recovery. Read
[SECURITY.md](SECURITY.md) for what the vault does and does not protect
against. No other plugin is required. The vault design was adapted from
`jtmb/veyra-monorepo` at commit `77dc53c86d0a657742e132bb2a12db122fd68c8f`;
this plugin is distributed under the MIT license.

The GUI registers a side panel, a header button, a sidebar entry, a menu item,
four commands and two host slots, and uses host colour, type and spacing tokens
only — there is no custom stylesheet. It registers **no Settings page**: vault
settings — idle lock, change passphrase, reset — are a **Settings** tab inside
the panel. The session header button shows only the lock icon and, once the
vault is unlocked with *n* saved secrets, the numeric count *n*; `Secrets · Locked`
while the vault is locked and `Secrets · n` once it is unlocked are the hover
text and accessible name.

## Features

### Locked vault panel

Open **Secrets** in the session side panel, from the panel's **+** menu, from
the header button, or with the **Open secrets** command (`mod+alt+shift+g`).
For a fresh vault the panel reads **Locked** and shows the create-vault form:
choose a master passphrase of at least 12 characters, confirm it, and tick
**I understand there is no passphrase recovery**. There is no recovery path if
you forget it.

<p align="center"><img src="assets/readme/locked-vault.png" width="800" alt="Secrets side panel on OpenCode Desktop 2.6.6 for a fresh vault in a throwaway profile: Locked status, the create-vault passphrase form with empty Master passphrase and Confirm passphrase fields, the no-recovery acknowledgement switch, the stay-unlocked switch and the Set a passphrase button"></p>

Once a vault exists, the same panel shows the unlock form instead: enter the
master passphrase and choose **Unlock**. The lock icon (**Lock vault**) in the panel header (or
the **Lock vault** command) locks it again.

### Secret list and detail

After unlocking, the **Secrets** tab lists each credential by name with its
variable alias, policy and project scope. Values are never shown in the list:
the made-up `GITHUB_PASSWORD` below is **Ask each time** and **Project limited**,
limited to one project folder, while `NPM_TOKEN` is **Always allow** for
**All projects**.

<p align="center"><img src="assets/readme/secret-list.png" width="800" alt="Unlocked Secrets panel on OpenCode Desktop 2.6.6, light theme, in a throwaway profile: Secrets heading over 2 saved, with a Build recipes icon button, a Lock vault icon button and a New secret button, Secrets, Activity and Settings tabs, a Search secrets field, and made-up secrets Deploy token (NPM_TOKEN, Always allow, All projects) and GitHub password (GITHUB_PASSWORD, Ask each time, Project limited), values hidden"></p>

Choose **New secret** to add one: give it a name, an alias such as
`BUILD_TOKEN`, and a value. Use **Ask** unless you want the configured
operation to run without a fresh approval. Optionally restrict the secret to
specific project folders. Treat names, descriptions and aliases as metadata;
do not paste a value into them or into chat. Open a secret's detail view to
edit its metadata or replace its value, or — for owner access, after
passphrase re-entry — reveal it briefly or copy it. Clipboard history is
outside the vault. The panel's other tabs are **Activity**, which shows
recipe-use decisions, and **Settings**, which sets the idle-lock interval or
changes or resets the passphrase.

**Browser password fills are withdrawn on OpenCode Desktop 2.6.** The 2.6 window half has no way to type into a
browser page, so the fill queue and fill UI are gone and `secrets.fill` returns `unavailable`. Copy a value from a
secret's detail view instead (after passphrase re-entry; clipboard history is outside the vault). Existing site
entries stay in secret metadata but do nothing. See [SECURITY.md](SECURITY.md#browser-password-fills).

**Stay unlocked across restarts.** With **Keep unlocked after restarts on this computer** on the unlock form (on by
default), the vault unlocks by itself when OpenCode starts. The passphrase is kept by OpenCode's host Secrets service
in this computer's operating-system keychain, for your account. **Settings → Security → Saved unlock → Forget**
turns this off. A saved unlock from the old 2.5 Electron profile is not carried over: unlock once and keep the switch
on to save it again. See [SECURITY.md](SECURITY.md#staying-unlocked-across-restarts).

**Agent tools never see values.** This is described here rather than shown:
an agent can call `secrets.list({})` to list the recipe names available to its
project, `secrets.run({ recipe: "release-build" })` to request a named recipe, or
`secrets.request({ variable: "BUILD_TOKEN" })` to ask you to add a credential
by alias. `secrets.run` accepts no command, arguments, path, workflow input,
socket or URL, and no tool result carries a credential value. A fixed command
recipe's redacted output is the one result an agent receives, capped at 16 KiB.

### Build recipes

In **Build recipes**, bind a credential to an explicitly configured GitHub
repository, workflow and ref. The made-up `release-build` recipe below is bound
to the `GITHUB_PASSWORD` credential and names `acme/app`, workflow
`release.yml` at ref `main` — owner, repository, workflow and ref shown, no secret
value.

<p align="center"><img src="assets/readme/build-recipes.png" width="800" alt="Build recipes view in the unlocked Secrets panel on OpenCode Desktop 2.6.6 in a throwaway profile: made-up recipes release-build (acme/app, release.yml at main) and install-update (a fixed command), both bound to credential GITHUB_PASSWORD, with a back arrow, a Lock vault icon button and a New recipe button, and no secret value"></p>

**New recipe** asks for a recipe ID, **Kind** (GitHub Actions or Command),
GitHub owner, repository, workflow, Git ref and the bound credential, and
confirms the exact target before saving. The GitHub adapter dispatches that
workflow through `api.github.com` without workflow inputs. An `accepted`
response means GitHub accepted the dispatch, not that the build passed. In
testing, use a stub transport and a synthetic token.

### Fixed command recipes

The same **Build recipes** view can configure a fixed **Command** recipe for the
machine that hosts the vault. Choose **Kind → Command**: give the recipe an ID,
an absolute executable path, a fixed JSON list of arguments, an existing
absolute working directory, whether a newline is appended to stdin (for
`sudo -S`), and the bound credential. The made-up `install-update` form below
sends `GITHUB_PASSWORD` on stdin to `/usr/bin/sudo -S /usr/bin/dpkg -i
/tmp/opencode-desktop.deb` in `/srv/updates`.

<p align="center"><img src="assets/readme/command-recipes.png" width="800" alt="New build recipe form in the unlocked Secrets panel on OpenCode Desktop 2.6.6 in a throwaway profile with Kind set to Command, made-up install-update values, working directory /srv/updates, the append-newline switch on and GITHUB_PASSWORD bound"></p>

The panel confirms the exact command, arguments, working directory and newline
before saving. A run sends only the bound credential to that fixed command's
stdin and closes it; no shell is used, and the value never appears in
arguments, environment, files, the tool result or the audit. Output is capped
at 16 KiB with every exact occurrence of the value replaced by `[REDACTED]`;
a run is killed when the vault locks, the agent cancels or after five minutes.
Command recipes run only on the machine hosting the vault: a remote Swarm node
is not a target in this version, so a value added here is never sent to
another computer. An **Always allow** command runs without a fresh approval;
use it only for a fixed command you trust.
[SECURITY.md](SECURITY.md#owner-approved-fixed-command-recipes) has the limits.

### Requests

When a recipe's credential policy is **Ask**, an agent's run waits as a
request. The **Requests** tab appears first with the number waiting, and the
Secrets list points to it. Each request leads with where the secret would go:
the repository and ref, or the full fixed command and its working directory.
Below are the recipe and its revision, the project, the agent and chat asking,
the secret's version and when the request expires. **Approve once** approves
that single run (dispatch or command); **Deny** refuses it. A request that runs
out says it expired and that the secret was not used. Characters that would hide
or reorder part of a command are written out, such as `\u{202e}`.

<p align="center"><img src="assets/readme/pending-approvals.png" width="800" alt="Requests tab of the unlocked Secrets panel on OpenCode Desktop 2.6.6 in a throwaway profile, with one made-up request: Allow one use of GITHUB_PASSWORD, destination acme/app at main in large text, then recipe release-build, project, agent and chat, secret version 2 and expiry, with equal Approve once and Deny buttons"></p>

The approval is single-use and expiring, tied to the panel's in-memory vault
capability, and the project scope is checked again after you decide.

## See it in action

<p align="center"><img src="assets/readme/demo.gif" width="800" alt="Animation: the locked Secrets panel on OpenCode Desktop 2.6.6, the unlocked secret list, the Deploy token detail with its value hidden, the Build recipes view, then back to the secret list"></p>

The locked Secrets panel, the unlocked secret list, the **Deploy token** detail
with its value hidden, **Build recipes**, then back to the list. Captured in a throwaway Desktop 2.6.6
profile with made-up data.

## Installation

Paste this into an OpenCode chat and the agent installs it for you:

```text
Install the Secrets plugin by following plugins/secrets/setup.md step by step.
Dry-run first, show me what will change, then apply it and run the verification step.
```

**Prefer the terminal?** Run on OpenCode Desktop 2.6 or newer (checked on 2.6.6). From the plugin directory, with Node.js 22.12+ and npm available:

```sh
npx --yes bun install --frozen-lockfile
npx --yes bun run verify
```

There is no build step on Desktop 2.6: the window half loads from
`gui/plugin.toml` and `gui/**`, and the compiled core `gui/lib/core.js` is
checked in.

If Windows Node is running in a UNC checkout, follow the
[Windows UNC instructions](docs/TESTING.md#windows-unc-checkouts).

In `opencode.jsonc`, list the plugin; the monorepo config already does. The
local path is relative to that config file:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [{ "package": "./plugins/secrets" }]
}
```

Then restart the background service as in [setup.md](setup.md). The agent
setup must never create, read or store a vault passphrase for you — you set it
yourself in the panel. A disposable test profile must also pass every
isolation check in [Testing](docs/TESTING.md); if it does not, the plugin
stays inert.

## Usage

| Surface | How to open | What it does |
| --- | --- | --- |
| Secrets side panel | **Secrets** tab in the session side panel (560 px wide), the panel **+** menu, the header button, or **Open secrets** (`mod+alt+shift+g`) | Create or unlock the vault; list, add, edit and reveal credentials; pending approvals |
| New secret form | **New secret** button, the **Add secret** command, or `/secret <VARIABLE>` in the composer | Add a credential with name, alias and value, an Ask, Always allow or Deny policy, and optional project restriction |
| Build recipes view | **Build recipes** icon button (terminal icon) in the panel header | Bind a credential to a GitHub owner, repository, workflow and ref, or to a fixed command with arguments, working directory and stdin newline flag |
| Activity and Settings tabs | Tabs inside the Secrets panel | Activity shows recipe-use decisions; Settings sets idle lock and changes or resets the passphrase |
| Agent tools | `secrets.list`, `secrets.run`, `secrets.request` and `secrets.fill` called by an agent | List recipe names, run a named recipe under its policy, or ask the owner to add a credential — never values. `secrets.fill` returns `unavailable` on Desktop 2.6 |

The sidebar entry is a `sidebar.header` slot button (order 24) that opens the
Secrets panel. The panel is also reachable from the header button, the panel
menu and the command palette. On a narrow window the panel is also reachable
from the host's **More…** menu.

## Configuration

The vault lives in your per-user data directory and is encrypted with a
passphrase only you know; there is no recovery, by design.

| System | Default directory |
| --- | --- |
| Windows | `%LOCALAPPDATA%\opencode-secrets` |
| macOS | `~/Library/Application Support/opencode-secrets` |
| Linux | `$XDG_DATA_HOME/opencode-secrets`, or `~/.local/share/opencode-secrets` if unset |

An absolute `OPENCODE_SECRETS_DIR` overrides that location. The panel's
**Settings** tab sets the idle-lock interval (Off, 15 minutes, 1 hour or 4 hours),
changes the passphrase, or resets the vault — reset deletes both on-disk vault
generations. Test runs opt in to a disposable profile with
`OPENCODE_SECRETS_ISOLATED_PROFILE`; a test profile that fails validation
leaves the plugin inert and never falls back to your real vault.

## Requirements

- OpenCode Desktop 2.6 or newer (checked on 2.6.6) with a plugin-capable host: **Settings → About**.
- Node.js 22.12 or newer: `node --version`, with npm available.
- Bun, fetched by `npx` when it is not installed: `npx --yes bun --version`.

## Documentation

- [Setup guide](setup.md) — prerequisites, dry run, applied changes, rollback and verification.
- [Security](SECURITY.md) — what the vault protects against, and what it does not.
- [Architecture](docs/ARCHITECTURE.md) — storage, encryption and the recipe runner.
- [Testing](docs/TESTING.md) — unit, host-stub GUI and off-screen Desktop capture commands.
- [Desktop 2.6 differences](docs/GUI-2.6.md) — Psychoscript window half, host services, withdrawn fill.
- [Porting](docs/PORTING.md) — what was carried over and what was left out.

## Limits

- **No passphrase recovery.** Forgetting the master passphrase loses the vault;
  reset deletes both on-disk generations and every stored credential.
- **Agents never receive values.** A trusted recipe uses a credential only at
  its fixed authorized destination and returns a limited outcome rather than
  forwarding provider output. The GitHub adapter sends the token only as the
  HTTPS authorization header to `api.github.com`, rejects redirects and
  discards response data; a command recipe writes it only to the fixed
  command's stdin, with no shell, and redacts the bounded output. A destination
  or command can see the credential it receives, so review the repository,
  workflow, ref and token scope (or the command, arguments and working
  directory) before authorizing a recipe. Command recipes run only on the
  machine hosting the vault server; there is no remote node target in this
  version.
- **Accepted is not passed.** An `accepted` response means GitHub accepted
  the dispatch, not that the build passed. Cancellation does not undo a
  dispatch an endpoint already accepted.
- **Unsupported integrations.** `GH_TOKEN` for `gh`, `${NPM_TOKEN}` in
  `.npmrc`, and an environment-backed `GIT_ASKPASS` for HTTPS Git are not
  supported. Never pass a vault value to them from an agent-controlled shell
  or file. OAuth, SSH keys, import and sync are out of scope.
- **Browser password fills are withdrawn on Desktop 2.6.** `secrets.fill` remains
  registered and returns `unavailable`; the panel has no fill queue. Copy a value
  from a secret's detail view instead.
- **The window half loads from `gui/plugin.toml`.** It is a Psychoscript plugin
  (contract 1.21, `server-write` and `secrets`) with no build step. The running
  server reads each `package.json` when it starts, so after changing plugin files
  restart OpenCode Desktop to pick up the manifest.
- **Reveal and copy are owner actions.** They require passphrase re-entry,
  reveal is cleared on timeout, navigation or lock, and copy writes to the
  system clipboard, which other applications and clipboard history can retain.
- **Redaction is defense in depth, not a boundary.** While unlocked, a hook
  rewrites known values in tool results before the model sees them, but it
  cannot cover shell spools or other host-side copies. The vault is not a
  sandbox against the same OS account, an administrator, a debugger, a
  compromised host or a compromised endpoint.
- **Linux verification limit.** The build and stub tests do not verify the
  packaged Linux Desktop panel, vault unlock, or recipe execution; there is
  no keyring backend to configure or test.
