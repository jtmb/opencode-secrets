// Off-screen Secrets captures on Desktop 2.6.6 (Windows only), for the visual review of the 2.6 port (card 12.5).
// A private copy of gui/ has its Server and Secrets transport lines replaced with made-up data, a scratch profile per
// capture, and a scratch driver plugin that runs the real `opencode-secrets.open` command. No vault, profile or live
// account is used and the window is never shown.
// Usage (from plugins/secrets): SECRETS_OFFSCREEN_EXE=<opencode-desktop.exe> node tests/panel-appearance.mjs <out dir>
//   <state>[:<theme>] ...   states: locked | create | populated | empty | narrow | detail | new | recipes | activity |
//   settings | approvals | approvals-notice | error | loading | command-recipe | command-form | command-approval |
//   command-recipe-narrow | command-form-narrow | command-approval-narrow | long-approval-narrow | edit | replace | confirm | change |
//   lockHover | recipesHover | menuHover; theme: dark (default) | light.
// A hover state moves the synthetic pointer (never the system pointer) and passes only when the host draws its tooltip.
// Writes <state>-<theme>.png and fails unless the tree shows the state's expected text and no "Stopped drawing".
// SECRETS_TREE_DIR keeps each drawn tree, SECRETS_KEEP_ROOT the scratch folder, SECRETS_DEBUG the host's output.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const output = resolve(process.argv[2] || "")
// Hover states: [base state, tooltip text, logical x, y] in the fixed 1160x800 scene.
const HOVERS = {
  lockHover: ["populated", "Lock vault", 1014, 119],
  recipesHover: ["populated", "Build recipes", 986, 119],
  menuHover: ["detail", "Secret actions", 1100, 119],
}
const STATES = Object.keys(HOVERS).concat(["locked", "create", "populated", "empty", "narrow", "detail", "new", "recipes", "activity", "settings", "approvals", "approvals-notice", "error", "loading", "command-recipe", "command-form", "command-approval", "command-recipe-narrow", "command-form-narrow", "command-approval-narrow", "long-approval-narrow", "edit", "replace", "confirm", "change"])
const runs = process.argv.slice(3).map((arg) => { const [state, theme = "dark"] = arg.split(":"); return { state, theme } })
if (!process.argv[2] || !runs.length || runs.some((r) => !STATES.includes(r.state) || !["dark", "light"].includes(r.theme))) {
  throw Error(`Usage: <out dir> <state>[:<theme>] ...; states ${STATES.join(", ")}; themes dark, light`)
}
const exe = process.env.SECRETS_OFFSCREEN_EXE
if (!exe || process.platform !== "win32") throw Error("Requires reviewed Windows Desktop 2.6.6 offscreen tooling")
// The installed Desktop this port is checked against: 2.6.6 (sha256 re-pinned 2026-12-21; was 2.6.5 df77aa7dâ€¦).
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex")
if (sha(exe) !== "03133456be9031ada603d87f7870cfbf937683bb932ed18cd2a9184672f1469c" ||
  sha(exe.replace(/\.exe$/i, ".dll")) !== "f03a099f7c0edc8242440ab5b764c938c85ce4c3fea2c651c099d6eb81fd13d9") throw Error("Wrong Desktop build")

const TOKEN = "A".repeat(43)
const ITEMS = [
  { id: "cred_1", name: "GitHub password", variable: "GITHUB_PASSWORD", description: "Work account", projects: ["C:\\work\\app"],
    commands: [], sites: ["https://github.com"], policy: "ask", valueVersion: 2, createdAt: 1, updatedAt: 2, lastUsedAt: null, useCount: 0 },
  { id: "cred_2", name: "Deploy token", variable: "NPM_TOKEN", description: "Registry publish", projects: [],
    commands: [], sites: [], policy: "allow", valueVersion: 1, createdAt: 1, updatedAt: 1, lastUsedAt: 1766000000000, useCount: 3 },
]
const BINDING = {
  recipe: { id: "release-build", kind: "github-actions-dispatch", owner: "acme", repository: "app", workflow: "release.yml", ref: "main" },
  credentialId: "cred_1", revision: "rev_1",
}
const APPROVAL = {
  id: "apr_1", expiresAt: Date.UTC(2026, 11, 20, 12, 30, 0),
  request: { sessionID: "ses_agent", project: "C:\\work\\app", agent: "build", operation: "release-build", variable: "GITHUB_PASSWORD",
    destination: "acme/app", ref: "main", recipeRevision: "rev_1", valueVersion: 2 },
}
const AUDIT = [
  { at: Date.UTC(2026, 11, 20, 11, 0, 0), decision: "allowed", variables: ["NPM_TOKEN"], exitCode: 0, operation: "publish",
    session: "ses_audit", agent: "build", cwd: "C:\\work\\app", valueVersions: [1] },
  { at: Date.UTC(2026, 11, 20, 11, 5, 0), decision: "denied", variables: ["GITHUB_PASSWORD"], exitCode: null },
]
const COMMAND_BINDING = {
  recipe: { id: "install-update", kind: "command", command: "/usr/bin/sudo",
    args: ["-S", "/usr/bin/dpkg", "-i", "/tmp/opencode-desktop.deb"], cwd: "/srv/updates", newline: true },
  credentialId: "cred_1", revision: "rev_2",
}
const COMMAND_APPROVAL = {
  id: "apr_2", expiresAt: Date.UTC(2026, 11, 20, 12, 35, 0),
  request: { sessionID: "ses_agent", project: "C:\\work\\app", agent: "build", operation: "install-update", variable: "GITHUB_PASSWORD",
    destination: "/usr/bin/sudo", ref: "/srv/updates", args: ["-S", "/usr/bin/dpkg", "-i", "/tmp/opencode-desktop.deb"], newline: true,
    recipeRevision: "rev_2", valueVersion: 2 },
}
// Unbroken text longer than any panel: it must wrap whole, never clip.
const LONG_APPROVAL = { ...COMMAND_APPROVAL, id: "apr_3", request: { ...COMMAND_APPROVAL.request,
  destination: "/opt/" + "deploymenttools".repeat(9) + "end/tool", ref: "/srv/" + "releasesarchive".repeat(9) + "end",
  args: ["--package", "/tmp/" + "opencodedesktop".repeat(9) + "end.deb", "invoice\u202egpj.exe"] } }
const SCENARIOS = {
  locked: { pass: "", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  create: { pass: "", status: { initialized: false, locked: true, count: 0, idleMinutes: 15, retrySeconds: 0 }, items: [], approvals: [], recipes: [], activity: [] },
  populated: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  empty: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 0, idleMinutes: 15, retrySeconds: 0 }, items: [], approvals: [], recipes: [], activity: [] },
  narrow: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  detail: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  new: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  recipes: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  activity: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  settings: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  approvals: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [APPROVAL], recipes: [BINDING], activity: AUDIT },
  "approvals-notice": { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [APPROVAL], recipes: [BINDING], activity: AUDIT },
  error: { pass: "", status: { initialized: true, locked: true, count: 0, idleMinutes: 15, retrySeconds: 0 }, items: [], approvals: [], recipes: [], activity: [] },
  loading: { pass: "", status: { initialized: true, locked: true, count: 0, idleMinutes: 15, retrySeconds: 0 }, items: [], approvals: [], recipes: [], activity: [] },
  "command-recipe": { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING, COMMAND_BINDING], activity: AUDIT },
  "command-form": { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  "command-approval": { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [APPROVAL, COMMAND_APPROVAL], recipes: [BINDING, COMMAND_BINDING], activity: AUDIT },
  "command-recipe-narrow": { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING, COMMAND_BINDING], activity: AUDIT },
  "command-form-narrow": { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  edit: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  replace: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  confirm: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  change: { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT },
  "long-approval-narrow": { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [LONG_APPROVAL], recipes: [BINDING], activity: AUDIT },
  "command-approval-narrow": { pass: "synthetic remembered passphrase", status: { initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0 }, items: ITEMS, approvals: [APPROVAL, COMMAND_APPROVAL], recipes: [BINDING, COMMAND_BINDING], activity: AUDIT },
}
const EXPECTED = {
  locked: "Master passphrase", create: "Choose a master passphrase", populated: "GitHub password", empty: "No secrets saved.",
  narrow: "Deploy token", detail: "Value hidden", new: "Project limits", recipes: "release-build", activity: "Vault activity",
  settings: "Auto-lock", approvals: "Allow one use of GITHUB_PASSWORD?", "approvals-notice": "1 request is waiting", error: "Secrets service unavailable", loading: "Reading vault",
  "command-recipe": "install-update", "command-form": "Fixed command only", "command-approval": "/srv/updates",
  "command-recipe-narrow": "install-update", "command-form-narrow": "Fixed command only", "command-approval-narrow": "/srv/updates", "long-approval-narrow": "\\u{202e}gpj.exe",
  edit: "Save details", replace: "New credential value", confirm: "Reveal secret", change: "Confirm new passphrase",
}
const AFTER = {
  edit: 'if (state.s.items && state.s.items.length) { clearInterval(captureTimer); state.selectItem("cred_1"); state.startEditSecret(state.s.items[0]) }',
  replace: 'if (state.s.items && state.s.items.length) { clearInterval(captureTimer); state.selectItem("cred_1"); state.startReplace() }',
  confirm: 'if (state.s.items && state.s.items.length) { clearInterval(captureTimer); state.selectItem("cred_1"); state.openSecretConfirm("reveal") }',
  change: 'if (state.token()) { clearInterval(captureTimer); state.setTab("settings"); state.openChangePassphrase() }',
  detail: 'if (state.s.items && state.s.items.length) { clearInterval(captureTimer); state.selectItem("cred_1") }',
  new: 'if (state.token()) { clearInterval(captureTimer); state.startNewSecret("") }',
  recipes: 'if (state.token()) { clearInterval(captureTimer); state.setShowRecipes(true) }',
  approvals: 'if (state.s.approvals.length) { clearInterval(captureTimer); state.setTab("requests") }',
  "command-approval": 'if (state.s.approvals.length) { clearInterval(captureTimer); state.setTab("requests") }',
  "long-approval-narrow": 'if (state.s.approvals.length) { clearInterval(captureTimer); state.setTab("requests") }',
  "command-approval-narrow": 'if (state.s.approvals.length) { clearInterval(captureTimer); state.setTab("requests") }',
  activity: 'if (state.token()) { clearInterval(captureTimer); state.setTab("activity") }',
  settings: 'if (state.token()) { clearInterval(captureTimer); state.setTab("settings") }',
  "command-recipe": 'if (state.token()) { clearInterval(captureTimer); state.setShowRecipes(true) }',
  "command-form": 'if (state.token()) { clearInterval(captureTimer); state.setShowRecipes(true); state.startNewRecipe(); state.setRecipeKind("command"); editors.recipeId.SetText("install-update"); editors.recipeCommand.SetText("/usr/bin/sudo"); editors.recipeArgs.SetText("[\\"-S\\",\\"/usr/bin/dpkg\\",\\"-i\\",\\"/tmp/opencode-desktop.deb\\"]"); editors.recipeCwd.SetText("/srv/updates"); state.setRecipeNewline(true); state.setRecipeCredential("cred_1"); state.bump() }',
  "command-recipe-narrow": 'if (state.token()) { clearInterval(captureTimer); state.setShowRecipes(true) }',
  "command-form-narrow": 'if (state.token()) { clearInterval(captureTimer); state.setShowRecipes(true); state.startNewRecipe(); state.setRecipeKind("command"); editors.recipeId.SetText("install-update"); editors.recipeCommand.SetText("/usr/bin/sudo"); editors.recipeArgs.SetText("[\\"-S\\",\\"/usr/bin/dpkg\\",\\"-i\\",\\"/tmp/opencode-desktop.deb\\"]"); editors.recipeCwd.SetText("/srv/updates"); state.setRecipeNewline(true); state.setRecipeCredential("cred_1"); state.bump() }',
}

function script(profile, hover) {
  const file = join(profile, "pointer.json")
  writeFileSync(file, JSON.stringify([{ t: 0.9, type: "move", x: hover[2], y: hover[3] }]))
  return file
}

mkdirSync(output, { recursive: true })
const root = mkdtempSync(join(tmpdir(), "secrets-look-"))
try {
  const dir = join(root, "plugins", "opencode-secrets")
  cpSync(resolve("gui"), dir, { recursive: true })
  const initFile = join(dir, "init.js")
  const original = readFileSync(initFile, "utf8")
  const SERVER_LINE = 'Server: service(ctx, "Server"),'
  const SECRETS_LINE = 'Secrets: service(ctx, "Secrets"),'
  const START_LINE = "  state.start()"
  if (!original.includes(SERVER_LINE) || !original.includes(SECRETS_LINE) || !original.includes(START_LINE)) {
    throw Error("gui/init.js changed: update the capture's stand-in")
  }
  const driver = join(root, "plugins", "zz-capture")
  mkdirSync(driver)
  writeFileSync(join(driver, "plugin.toml"), 'id = "zz-capture"\nname = "Capture"\nversion = "0.1.0"\ncontract = "1.21"\n')
  writeFileSync(join(driver, "init.js"), `module.exports = require("@opencode/plugin").defineWindow((ctx) => {
  setTimeout(() => { ctx.GetService("Commands").Run("opencode-secrets.open") }, 0)
})
`)
  for (const { state, theme } of runs) {
    const name = `${state}-${theme}`
    const profile = join(root, name)
    mkdirSync(profile)
    const hover = HOVERS[state]
    const base = hover ? hover[0] : state
    const fixture = SCENARIOS[base]
    const FIXTURES = `"use strict";
const captureState = ${JSON.stringify(base)};
const captureFixture = ${JSON.stringify({ ...fixture, token: TOKEN })};
const captureServer = {
  RpcAsync(rpcId, method, input, opts) {
    if (captureState === "loading") return new Promise(() => {});
    if (captureState === "error") return Promise.resolve({ ok: false, status: 500, json: { message: "made-up failure" }, text: "" });
    let answer;
    if (method === "status") {
      const base = captureFixture.status;
      answer = base.initialized === false ? base
        : Object.assign({}, base, { locked: !captureUnlocked, count: captureFixture.items.length });
    } else if (method === "unlock") { captureUnlocked = true; answer = { token: captureFixture.token }; }
    else if (method === "create") { captureUnlocked = true; answer = { token: captureFixture.token }; }
    else if (method === "lock") { captureUnlocked = false; answer = { ok: true }; }
    else if (method === "list") answer = { items: captureFixture.items };
    else if (method === "pendingApprovals") answer = { approvals: captureFixture.approvals };
    else if (method === "recipes") answer = { recipes: captureFixture.recipes };
    else if (method === "activity") answer = { entries: captureFixture.activity };
    else answer = { ok: true };
    return Promise.resolve({ ok: true, status: 200, json: { output: answer }, text: "" });
  },
  OnEvent() { return { Connect() { return () => {} } }; },
};
let captureUnlocked = false;
const captureSecrets = {
  Available() { return ${fixture.pass ? "true" : "false"}; },
  GetAsync() { return Promise.resolve(${JSON.stringify(fixture.pass || null)}); },
  SetAsync() { return Promise.resolve(true); },
  DeleteAsync() { return Promise.resolve(true); },
};
`
    const after = AFTER[base]
      ? `  setTimeout(function () { const captureTimer = setInterval(function () { ${AFTER[base]} }, 120) }, 300)\n`
      : ""
    const patched = original
      .replace('"use strict"', FIXTURES.trimStart())
      .replace(SERVER_LINE, "Server: captureServer,")
      .replace(SECRETS_LINE, "Secrets: captureSecrets,")
      .replace(START_LINE, after + START_LINE)
    writeFileSync(initFile, patched)
    const env = { OPENCODE_NO_LOCAL_SERVER: "1", OPENCODE_DISABLE_AUTOUPDATE: "1", RUNE_DIRS_ROOT: profile }
    for (const k of ["SystemRoot", "WINDIR", "PATH", "COMSPEC"]) env[k] = process.env[k]
    for (const k of ["HOME", "USERPROFILE", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "OPENCODE_CONFIG_DIR", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) env[k] = profile
    const png = join(output, `${name}.png`)
    const result = spawnSync(exe, ["--snap", png, "--theme", theme, "--size", state.includes("narrow") ? "820x800" : "1160x800",
      "--plugin-dir", join(root, "plugins"), "--scene", "streaming", "--at", hover ? "2" : "0.5", "--tree", join(profile, "tree.json")]
      .concat(hover ? ["--script", script(profile, hover)] : []),
    { env, cwd: profile, windowsHide: true, timeout: 30000, encoding: "utf8" })
    console.log(name, result.status)
    if (process.env.SECRETS_DEBUG) console.log(String(result.stdout).slice(-1500), String(result.stderr).slice(-2500))
    if (result.status !== 0) throw result.error || Error((result.stderr || "").slice(-400))
    if (!existsSync(png) || statSync(png).size === 0) throw Error(`No capture written for ${name}`)
    const tree = readFileSync(join(profile, "tree.json"), "utf8")
    if (process.env.SECRETS_TREE_DIR) writeFileSync(join(process.env.SECRETS_TREE_DIR, `${name}.tree.json`), tree)
    if (hover && JSON.parse(tree).tooltip?.text !== hover[1]) throw Error(`${name}: no "${hover[1]}" tooltip at ${hover[2]},${hover[3]}`)
    if (!hover && !tree.includes(EXPECTED[state])) throw Error(`Missing ${EXPECTED[state]} in ${name}`)
    if (tree.includes("Stopped drawing")) throw Error(`The panel stopped drawing in ${name}`)
  }
} finally {
  if (process.env.SECRETS_KEEP_ROOT) console.log("kept", root)
  else rmSync(root, { recursive: true, force: true, maxRetries: 3 })
}
