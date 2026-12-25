# Security boundary

The vault is enabled in your normal OpenCode profile. Its data lives in the per-user directory:
- Windows: `%LOCALAPPDATA%\opencode-secrets`
- macOS: `~/Library/Application Support/opencode-secrets`
- Linux: `$XDG_DATA_HOME/opencode-secrets`, or `~/.local/share/opencode-secrets` if that is unset

An absolute `OPENCODE_SECRETS_DIR` overrides that location. Test runs opt in to a disposable profile with
`OPENCODE_SECRETS_ISOLATED_PROFILE`. A test profile that fails validation leaves the plugin inert; it never
falls back to your real vault. Read the limits below before storing a real token.

## Protected channels

Credentials and the vault passphrase must not enter model context, agent tool
arguments or results (including metadata or errors), chat/database rows or
database sidecars, logs, persistent renderer storage, RPC events, process
argv, plaintext vault bytes, or temporary files. The only intentional
plaintext paths are the owner's management interface and its authenticated
RPC, working memory, explicit owner reveal/copy, the GitHub adapter's
authorized HTTPS request and the stdin of an owner-configured fixed command
recipe. Owners must not paste values into searchable or agent-visible metadata.

## Controls and limits

- Only the vault owner enters values; model-facing tools must never load or
  return plaintext for display. A trusted recipe adapter uses a credential
  only at its fixed authorized destination and returns a limited outcome
  rather than forwarding provider output.
- Never deliver a credential through the OpenCode shell tool, the Session
  Shell API, process arguments, environment variables, or secret-bearing
  files. In an isolated OpenCode 2.3.2 test, an after-tool hook sanitized the
  model payload and tool transcript, but the shell spool retained the raw
  synthetic output. The Session Shell API also kept raw output in a separate
  `shell` message. Redaction is defense in depth, not a security boundary.
- Base project authorization on the live host session's canonical directory,
  never on a directory supplied by a model or tool argument. Refuse uncertain
  or missing locations and recheck the scope after approval.
- The shell may inherit the local server password; host approval replies
  alone do not prove owner intent. Use a single-use, expiring approval tied
  to the panel's in-memory vault capability. This does not protect against
  malicious code that can read or alter the Desktop or server process.
  The disposable S0 host test observed an unauthenticated HTTP 401 and the
  presence of the server password in the shell environment; it did not
  retrieve or use its value.
- The GitHub adapter sends the token only as the HTTPS Authorization header to
  `api.github.com`; it rejects redirects and discards response data. The
  destination can see the token. Review the repository, workflow, ref and
  token scope before authorizing a recipe. Cancellation does not undo a dispatch
  an endpoint already accepted. A fixed command recipe writes the value only to
  the fixed child's stdin (see below); the child can see it.
- Redaction tests cover literal, base64, base64url, URL-encoded and hex forms.
  They do not prove arbitrary transforms are safe.
- While the vault is unlocked, a global `tool.execute.after` hook rewrites known
  values in every tool's result and error to `[REDACTED:VARIABLE]` before the
  model and transcript see them. It decrypts the stored values for each call
  and wipes the buffers once its patterns are built. It is inactive while the
  vault is locked, and it cannot cover shell spools or other host-side copies
  made before the hook runs. Recipes must not depend on it.
- Lock releases and wipes owned key/value buffers, not all JavaScript strings
  or native runtime copies. The vault is not a sandbox against the same OS
  account, an administrator, debugger, compromised host or compromised
  endpoint. Encrypted backups provide no rollback protection or guarantee of
  secure deletion.
- The owner can explicitly reveal or copy after passphrase re-entry. Reveal
  is cleared on timeout, navigation or lock. Copy writes to the system
  clipboard; other applications and clipboard history can retain it. The
  two-second “Copied!” label is feedback, not a clipboard expiration timer.

## Owner-approved fixed command recipes

Owner-configured fixed command recipes (`kind: "command"`) pass a credential to one fixed executable on the machine
hosting the vault server (added 2026-12-20, card `mxvjaiuk-t-1qyx72`, after the owner chose "Build owner-approved
command recipes first").

- **Owner-only configuration.** In the unlocked panel the owner sets the recipe ID, an absolute executable path, up to
  32 fixed arguments (each at most 512 characters, no NUL), an existing absolute working directory, whether one newline
  is appended to stdin, and the bound credential. `parseRecipe` (`src/recipes.ts`) validates the record on every
  read/write. Agent tools still accept only `{ recipe: "<id>" }`: no agent-supplied command, argument, working
  directory, environment entry, file, URL or extra input. `secrets.list` shows recipe IDs only.
- **Approval and scope.** Ask, Always allow, Deny and project scope apply as for GitHub recipes. With Ask the panel
  shows the exact fixed command, arguments, working directory, newline flag, variable, requesting project, agent,
  session, recipe revision, value version and expiry; Approve once approves that run and Deny refuses it. The project
  scope and vault lease are re-checked under the vault lock right before execution.
- **Value channel.** The runner (`src/command.ts`) starts the fixed executable with `child_process.spawn`,
  `shell: false`, the server's normal environment and a hidden console window on Windows. Only the vault lease bytes
  (plus one newline when configured) go to the child's stdin, and stdin is closed afterwards. The value never enters
  argv, environment variables, files, tool input/result/error, RPC events, logs or the audit.
- **Result and limits.** Output is bounded to 16 KiB and every exact occurrence of the value and its JSON-escaped form
  is replaced with `[REDACTED]` before returning. The tool result is `{ status: "exited", exitCode, output }` or a
  fixed failure status (`unavailable`, `cancelled`, `timed_out`). A 300-second default timeout (600-second cap),
  agent cancellation or a vault lock kills the child; a spawn error or invalid path returns `unavailable`.
- **Audit.** The audit records only fixed metadata: decision, operation (recipe ID), variable, value version,
  requesting project, session, agent and exit code (`0` when it exited 0, `1` otherwise, `null` when never run). It
  never records command output or the value.
- **Limits.** A process that receives the credential can see it; output redaction cannot control what the fixed command
  records, communicates or transforms, so configure only commands you trust completely and prefer Ask over Always
  allow. Command recipes run on the machine hosting the vault server: a remote Swarm node is not a target in this
  version, and a value added on one machine is never sent to another computer. The vault is not a sandbox against the
  same OS account or an administrator.

## Browser password fills (withdrawn on Desktop 2.6)

Desktop 2.6's plugin API has no confirmed way to type into a browser page (`BrowserTab.DevtoolsAsync` does not
document `Input.insertText`), so the fill queue, fill UI, Electron main-process half and `insertText` path were
removed in the 2.6 migration (migration plan Q3 default). `secrets.fill` stays registered and returns `unavailable`
without reading the vault or queueing anything. Existing "trusted sign-in sites" metadata on old credentials is kept
but unused. To sign in, open the secret's detail view, choose **Reveal** or **Copy** after passphrase
re-entry, and type it yourself; clipboard history is outside the vault.

## Staying unlocked across restarts

When the owner unlocks with **Keep unlocked after restarts on this computer** (on by default), the window half keeps
the passphrase through the host `Secrets` service (plugin key `remembered-unlock`) in the operating-system keychain
for this user. When the app starts, the panel unlocks the vault with it once. A later manual lock stays locked until
the next restart.

- **Turning it off.** Settings -> Security -> Saved unlock -> **Forget** deletes it, and so does resetting the
  vault. Changing the passphrase updates it.
- **Where it can't be protected.** If the host `Secrets` service is unavailable or refuses the value, nothing is
  saved and the unlock form asks for the passphrase. A saved unlock from the 2.5 Electron `safeStorage` store is not
  migrated; unlock once with the switch on to save it again.
- **One chance per window.** Each window gets one auto-unlock attempt, used up on the first vault status it sees.
  A window that first saw the vault unlocked never reopens it after a manual lock or the idle auto-lock.
- **Risk.** Anything that runs as the same operating-system user can decrypt this, so it removes the passphrase
  as a barrier against such code. That matches the existing limit above: the vault is not a sandbox against the
  same OS account.

See [Architecture](docs/ARCHITECTURE.md) for the host check matrix.
