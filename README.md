# OpenCode Secrets

Secrets is an OpenCode Desktop sidebar for a local, passphrase-encrypted
API-key and token vault. Credentials can be restricted to projects and assigned
an Ask, Always allow, or Deny policy. Agents request named build recipes, not
secret values.

The vault and its three agent tools (`secrets.list`, `secrets.run`,
`secrets.request`) load in your normal profile. The vault is stored in a
per-user directory (see [SECURITY.md](SECURITY.md)); on Windows that is
`%LOCALAPPDATA%\opencode-secrets`. Create the vault from the panel with your
own passphrase. There is no passphrase recovery. Read
[SECURITY.md](SECURITY.md) for what the vault does and does not protect
against. No other plugin is required.

## Build and load

Target: OpenCode Desktop 2.3.2. From the plugin directory, with Node.js 22.12+
and npm available:

```sh
npx --yes bun install --frozen-lockfile
npx --yes bun run build
```

If Windows Node is running in a UNC checkout, follow the
[Windows UNC instructions](docs/TESTING.md#windows-unc-checkouts).

In the **disposable** profile's `opencode.jsonc`, point at the built checkout.
The local path is relative to that config file:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [{ "package": "./plugins/secrets" }]
}
```

See [Testing](docs/TESTING.md) for the isolation requirements. An install entry
alone does not enable the vault or the tools.

## Use the panel

1. Open **Secrets** in the left sidebar (under Automations), or from a session
   in the header, panel menu, or command palette. The sidebar entry needs the
   app's own Automations row (checked on Desktop 2.4.3); without that row it
   is not shown. Create a vault with at least 12 Unicode code points and confirm the
   passphrase. There is no recovery path if you forget it.
2. Choose **New secret**. Give it a name, an alias such as `BUILD_TOKEN`, and a
   value. Use **Ask** unless you want the configured operation to run without a
   fresh approval. Optionally restrict the secret to specific project folders.
   Treat names, descriptions and aliases as metadata; do not paste a value into
   them or into chat.
3. For owner access, open the detail view to edit metadata, replace the value,
   reveal it briefly, or copy it. Reveal and copy require passphrase re-entry;
   clipboard history is outside the vault.
4. Use **Activity** to see recipe-use decisions and **Settings** to set an
   idle-lock interval, change the passphrase, or reset the vault. Reset deletes
   both on-disk vault generations.

## Run a trusted build recipe

In **Build recipes**, bind a credential to an explicitly configured GitHub
repository, workflow and ref. The current adapter dispatches that workflow
through `api.github.com` without workflow inputs. In testing, use a stub
transport and a synthetic token. An agent can call `secrets.list({})`,
`secrets.run({ recipe: "build-docs" })`, or
`secrets.request({ variable: "BUILD_TOKEN" })`. `secrets.run` accepts no command,
path, workflow input, socket or URL. An `accepted` response means GitHub
accepted the dispatch, not that the build passed.

`GH_TOKEN` for `gh`, `${NPM_TOKEN}` in `.npmrc`, and an environment-backed
`GIT_ASKPASS` for HTTPS Git are **not** supported integrations. Never pass a
vault value to them from an agent-controlled shell or file. OAuth, account
passwords, SSH keys, keychain integration, import, and sync are out of scope.

See [Security](SECURITY.md), [Architecture](docs/ARCHITECTURE.md), and
[Porting](docs/PORTING.md) for limits, design, and credits. The vault design was
adapted from `jtmb/veyra-monorepo` at commit `77dc53c86d0a657742e132bb2a12db122fd68c8f`.
This plugin is distributed under the [MIT license](LICENSE).
