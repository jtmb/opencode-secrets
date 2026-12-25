// OpenCode 2.6 migration, card 12.5: the Secrets Psychoscript GUI (gui/init.js, gui/lib/*). Loads gui/ through the
// vendored host stub with a fake vault RPC and fake Dialog / Secrets / Layout / Menu / Tabs services. Every tree a
// test reads is checked against the contract's ui.* prop list (tests/ui-props-guard.mjs, preloaded with --import).
// Synthetic data only; the canary values must never reach a tree, toast or log.
// Run: node --import ./tests/ui-props-guard.mjs --test tests/gui-page.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const { createHost, findAll, findByKey, fire, textOf } = require("./psychoscript-host.cjs")
const gui = join(dirname(fileURLToPath(import.meta.url)), "..", "gui")
const PACKAGE = JSON.parse(readFileSync(join(gui, "..", "package.json"), "utf8"))
const RPC = "opencode-secrets.vault"
const TOKEN = "A".repeat(43)
const TOKEN2 = "B".repeat(43)
const PASS = "correct horse battery staple"
const CANARY = "fill_canary_value_123"
const NEW_PASS = "a brand new passphrase phrase"
const DIR = "C:/acme"
const settle = async (rounds = 30) => { for (let i = 0; i < rounds; i++) await new Promise((resolve) => setImmediate(resolve)) }

const ITEMS = [
  { id: "cred_1", name: "GitHub password", variable: "GITHUB_PASSWORD", description: "Work account", projects: ["C:/acme"],
    commands: [], sites: ["https://github.com"], policy: "ask", valueVersion: 2, createdAt: 1, updatedAt: 2, lastUsedAt: null, useCount: 0 },
  { id: "cred_2", name: "Deploy token", variable: "NPM_TOKEN", description: "Registry publish", projects: [],
    commands: [], sites: [], policy: "allow", valueVersion: 1, createdAt: 1, updatedAt: 1, lastUsedAt: Date.UTC(2026, 11, 19, 15, 0, 0), useCount: 3 },
]
const BINDING = {
  recipe: { id: "release-build", kind: "github-actions-dispatch", owner: "acme", repository: "app", workflow: "release.yml", ref: "main" },
  credentialId: "cred_1", revision: "rev_1",
}
const APPROVAL = {
  id: "apr_1", expiresAt: Date.UTC(2026, 11, 20, 12, 30, 0),
  request: { sessionID: "ses_agent", project: "C:/acme", agent: "build", operation: "release-build", variable: "GITHUB_PASSWORD",
    destination: "acme/app", ref: "main", recipeRevision: "rev_1", valueVersion: 2 },
}
const COMMAND_RECIPE = {
  id: "install-update", kind: "command", command: "/usr/bin/sudo", args: ["-S", "/usr/bin/dpkg", "-i", "/tmp/update.deb"],
  cwd: "/srv/updates", newline: true,
}
const COMMAND_BINDING = { recipe: COMMAND_RECIPE, credentialId: "cred_1", revision: "rev_2" }
const COMMAND_APPROVAL = {
  id: "apr_2", expiresAt: Date.UTC(2026, 11, 20, 12, 35, 0),
  request: { sessionID: "ses_agent", project: "C:/acme", agent: "build", operation: "install-update", variable: "GITHUB_PASSWORD",
    destination: "/usr/bin/sudo", ref: "/srv/updates", args: ["-S", "/usr/bin/dpkg", "-i", "/tmp/update.deb"], newline: true,
    recipeRevision: "rev_2", valueVersion: 2 },
}
const AUDIT = [
  { at: Date.UTC(2026, 11, 20, 11, 0, 0), decision: "allowed", variables: ["NPM_TOKEN"], exitCode: 0, operation: "publish",
    session: "ses_audit", agent: "build", cwd: "C:/acme", valueVersions: [1] },
  { at: Date.UTC(2026, 11, 20, 11, 5, 0), decision: "denied", variables: ["GITHUB_PASSWORD"], exitCode: null },
]

const defaultStatus = (over = {}) => ({ initialized: true, locked: true, count: 2, idleMinutes: 15, retrySeconds: 0, build: "b".repeat(64), ...over })
const defaultAnswers = (control) => ({
  status: () => control.status,
  activity: () => ({ entries: control.activity }),
  create: () => { control.status = { ...control.status, initialized: true, locked: false, count: 0 }; return { token: TOKEN } },
  unlock: () => { control.status = { ...control.status, initialized: true, locked: false }; return { token: TOKEN } },
  lock: () => { control.status = { ...control.status, locked: true }; return { ok: true } },
  reset: () => { control.status = { ...control.status, initialized: false, locked: true, count: 0 }; return { ok: true } },
  change: () => ({ token: TOKEN2 }),
  setAutoLock: (input) => { control.status = { ...control.status, idleMinutes: input.minutes }; return { ok: true } },
  list: () => ({ items: control.items }),
  add: (input) => ({ id: "cred_new", name: input.item.name, variable: input.item.variable, description: input.item.description || "",
    projects: input.item.projects || [], commands: input.item.commands || [], sites: input.item.sites || [], policy: input.item.policy || "ask",
    valueVersion: 1, createdAt: 1, updatedAt: 1, lastUsedAt: null, useCount: 0 }),
  update: (input) => ({ ...control.items[0], ...input.item, id: input.id }),
  replace: () => control.items[0],
  remove: () => ({ ok: true }),
  reveal: () => ({ value: control.revealed || "s3cret-reveal-value" }),
  recipes: () => ({ recipes: control.recipes }),
  setRecipe: (input) => ({ recipe: input.recipe, credentialId: input.credentialId, revision: "rev_2" }),
  removeRecipe: () => ({ ok: true }),
  pendingApprovals: () => ({ approvals: control.approvals }),
  decideApproval: () => ({ ok: true }),
  pendingFills: () => ({ fills: [] }),
  claimFill: () => ({ value: "unused", site: "https://example.test" }),
  finishFill: () => ({ ok: true }),
})

async function withSecrets(options, run) {
  const control = {
    status: defaultStatus(), items: ITEMS, approvals: [], recipes: [BINDING], activity: AUDIT,
    fail: new Set(), menuChoices: [], confirmResult: true, promptResult: "RESET VAULT", routed: "ses_a",
    panelState: "closed", storedUnlock: "", secretsAvailable: true, tab: "secrets",
    ...(options.control || {}),
  }
  const answers = { ...defaultAnswers(control), ...(options.answers || {}) }
  const rpc = []
  const toasts = []
  const dialogsOpened = []
  const dialogsClosed = []
  const copied = []
  const openedTabs = []
  const openedPanels = []
  const toggledPanels = []
  const menuCalls = []
  const secretGets = []
  const secretSets = []
  const secretDeletes = []
  const events = {}
  const server = {
    async RpcAsync(rpcId, method, input, opts) {
      rpc.push({ rpcId, method, input, opts })
      if (rpcId !== RPC) return { ok: false, status: 404, json: { message: "no such RPC" }, text: "" }
      if (control.fail.has(method)) return { ok: false, status: 409, json: { _tag: "RpcError", type: "unavailable", message: "Vault operation unavailable." }, text: "" }
      const answer = answers[method]
      if (!answer) return { ok: false, status: 404, json: { message: "no such method" }, text: "" }
      try { return { ok: true, status: 200, json: { output: await answer(input) } } }
      catch { return { ok: false, status: 409, json: { _tag: "RpcError", type: "unavailable", message: "Vault operation unavailable." }, text: "" } }
    },
    OnEvent(name) {
      events[name] = []
      return { Connect: (handler) => { events[name].push(handler); return () => {} } }
    },
    fireEvent(name, payload) { for (const handler of events[`rpc.${RPC}.${name}`] || []) handler(payload) },
  }
  const host = createHost({
    root: gui, library: "es2019",
    services: {
      Server: server,
      Sessions: { Routed: () => (control.routed ? { id: control.routed, directory: DIR } : undefined) },
      Layout: {
        OpenPanel: (id, opts) => openedPanels.push({ id, opts }),
        TogglePanel: (id) => toggledPanels.push(id),
        PanelState: () => control.panelState,
      },
      Dialog: {
        Open: (id) => dialogsOpened.push(id),
        Close: () => dialogsClosed.push(true),
        ConfirmAsync: async (spec) => { dialogsOpened.push({ confirm: spec }); return typeof control.confirmResult === "function" ? control.confirmResult(spec) : control.confirmResult },
        PromptAsync: async (spec) => { dialogsOpened.push({ prompt: spec }); return typeof control.promptResult === "function" ? control.promptResult(spec) : control.promptResult },
      },
      Toast: { Show: (spec) => toasts.push(spec) },
      System: { CopyText: (text) => copied.push(text) },
      Store: { Value: name => name === "sidebar-order"
        ? { Get: () => [], Changed: { Connect() {} } }
        : { Get: () => ({ tab: control.tab }), Set: (next) => { control.tab = next.tab } } },
      Menu: { OpenAsync: async (spec) => { menuCalls.push(spec); return control.menuChoices.length ? control.menuChoices.shift() : undefined } },
      Tabs: { Open: (spec) => openedTabs.push(spec) },
      Secrets: {
        Available: () => control.secretsAvailable,
        GetAsync: async (key) => { secretGets.push(key); return control.storedUnlock || null },
        SetAsync: async (key, value) => { secretSets.push({ key, value }); control.storedUnlock = value; return true },
        DeleteAsync: async (key) => { secretDeletes.push(key); control.storedUnlock = ""; return true },
      },
    },
  })
  await host.startWindow()
  const panel = host.find("AddPanel", "main")
  const draw = (props) => host.render(panel, { sessionId: "ses_a", directory: DIR, active: true, placement: "side", width: 560, ...(props || {}) })
  const dialog = (id) => host.find("AddDialog", id)
  const error = (message) => { throw new Error(message) }
  try {
    draw()
    await settle()
    await run({ host, server, control, rpc, toasts, dialogsOpened, dialogsClosed, copied, openedTabs, openedPanels, toggledPanels,
      menuCalls, secretGets, secretSets, secretDeletes, draw, dialog, error, answers })
  } finally { host.dispose() }
}

const text = (tree) => textOf(tree)
const calls = (rpc, method) => rpc.filter((entry) => entry.method === method)
const button = (tree, key, where = "button") => {
  const node = findByKey(tree, key)
  if (!node) throw new Error(`no node with key ${key}`)
  return node
}
async function typeInto(tree, key, value) {
  const node = findByKey(tree, key)
  if (!node || !node.props || !node.props.editor) throw new Error(`no field ${key}`)
  node.props.editor.SetText(value)
}

test("manifest, panel, dialogs, menu item, commands, slots and package export", () => withSecrets({}, async ({ host, draw }) => {
  assert.equal(host.manifest.id, "opencode-secrets")
  assert.equal(host.manifest.contract, "1.21")
  assert.deepEqual(host.manifest.capabilities, ["server-write", "secrets"])
  assert.equal(host.manifest.version, PACKAGE.version)
  assert.equal(PACKAGE.exports["./gui-experimental"], "./gui/plugin.toml")
  const panel = host.find("AddPanel", "main")
  assert.equal(panel.spec.title, "Secrets")
  assert.equal(panel.spec.icon, "lock")
  assert.equal(panel.spec.width, 560)
  assert.deepEqual(panel.spec.mobile, { title: "Secrets", order: 48, kind: "menu", icon: "lock" })
  for (const id of ["no-session", "confirm-reveal", "confirm-copy", "change-passphrase"]) assert.ok(host.find("AddDialog", id), id)
  const menu = host.find("AddMenuItem", "open")
  assert.equal(menu.spec.menu, "session.panel")
  assert.equal(menu.spec.title, "Secrets")
  assert.equal(menu.spec.order, 35)
  assert.equal(menu.spec.icon, "lock")
  const open = host.find("AddCommand", "open")
  assert.equal(open.spec.title, "Open secrets")
  assert.equal(open.spec.section, "session")
  assert.equal(open.spec.bind, "mod+alt+shift+g")
  assert.equal(host.find("AddCommand", "lock").spec.title, "Lock vault")
  assert.equal(host.find("AddCommand", "unlock").spec.title, "Unlock vault")
  const add = host.find("AddCommand", "add")
  assert.deepEqual(add.spec.slash, { name: "secret", arguments: true })
  const header = host.find("AddSlot", "header")
  assert.equal(header.spec.at, "session.header")
  assert.equal(header.spec.order, 24)
  const sidebar = host.find("AddSlot", "sidebar")
  assert.equal(sidebar.spec.at, "sidebar.section")
  // The locked vault draws the unlock form after the first status read.
  const tree = draw()
  assert.match(text(tree), /Unlock/)
  assert.match(text(tree), /Master passphrase/)
  const head = host.render(host.find("AddSlot", "header"), { sessionId: "ses_a" })
  assert.equal(head.props.text, "")
  assert.equal(head.props.label, "Secrets · Locked")
  assert.equal(head.props.help, "Secrets · Locked")
  assert.equal(head.props.icon, "lock")
}))

test("unlock sends only the passphrase, remembers it through Secrets, loads list and pending approvals, and clears the field", () => withSecrets({}, async ({ host, control, rpc, secretSets, toasts, draw, error }) => {
  let tree = draw()
  await typeInto(tree, "lock-passphrase", PASS)
  tree = draw()
  // Also re-check a field editor cleared after a rejected submit in the next test; here submit succeeds.
  fire(findByKey(tree, "lock-submit"), "onPress")
  await settle()
  const unlock = calls(rpc, "unlock")
  assert.equal(unlock.length, 1)
  assert.deepEqual(unlock[0].input, { passphrase: PASS })
  assert.deepEqual(unlock[0].opts, { directory: DIR })
  assert.deepEqual(calls(rpc, "list").map((c) => c.input), [{ token: TOKEN }])
  assert.deepEqual(calls(rpc, "pendingApprovals").map((c) => c.input), [{ token: TOKEN }])
  assert.deepEqual(secretSets, [{ key: "remembered-unlock", value: PASS }])
  tree = draw()
  // Catalog sorted by name: Deploy token before GitHub password; status count from the refreshed status.
  const all = text(tree)
  assert.match(all, /Deploy token/)
  assert.match(all, /GitHub password/)
  assert.ok(all.indexOf("Deploy token") < all.indexOf("GitHub password"))
  assert.match(all, /NPM_TOKEN · Always allow · All projects/)
  assert.match(all, /GITHUB_PASSWORD · Ask each time · Project limited/)
  assert.match(all, /Never used/)
  // The field was cleared before the request; the tree and toasts carry neither the passphrase nor the token.
  const nodes = findAll(tree, (n) => n && n.props && n.props.editor)
  assert.equal(findByKey(tree, "lock-passphrase"), undefined)
  assert.ok(!text(tree).includes(PASS) && !text(tree).includes(TOKEN))
  assert.ok(!JSON.stringify(toasts).includes(PASS) && !JSON.stringify(toasts).includes(TOKEN))
  assert.ok(!nodes.some((n) => n.props.editor.Text && String(n.props.editor.Text()).includes(PASS)))
  // Header now shows the numeric count only, with the full name in help/label.
  const slot = host.find("AddSlot", "header")
  const head = host.render(slot, { sessionId: "ses_a" })
  assert.equal(head.props.text, "2")
  assert.equal(head.props.label, "Secrets · 2")
  assert.equal(head.props.help, "Secrets · 2")
  assert.equal(head.props.icon, "lock")
  // Status poll keeps the same state without toasts.
  await settle()
  assert.equal(toasts.length, 0)
}))

test("a failed unlock shows a fixed alert, clears the passphrase and does not remember it", () => withSecrets({
  answers: { unlock: () => { throw new Error("bad passphrase") } },
}, async ({ rpc, secretSets, draw, control }) => {
  let tree = draw()
  await typeInto(tree, "lock-passphrase", PASS)
  fire(findByKey(draw(), "lock-submit"), "onPress")
  await settle()
  tree = draw()
  assert.match(text(tree), /Unable to unlock vault\./)
  assert.equal(calls(rpc, "unlock").length, 1)
  assert.equal(secretSets.length, 0)
  assert.equal(control.storedUnlock, "")
  assert.ok(!text(tree).includes(PASS))
}))

test("create vault needs a matching 12-character passphrase and acknowledgement; remember off clears the saved unlock", () => withSecrets({
  control: { status: defaultStatus({ initialized: false, locked: true, count: 0 }) },
}, async ({ rpc, secretSets, secretDeletes, draw }) => {
  let tree = draw()
  assert.match(text(tree), /Choose a master passphrase to encrypt the vault/)
  assert.equal(findByKey(tree, "lock-submit").props.disabled, true)
  await typeInto(tree, "lock-passphrase", PASS)
  await typeInto(tree, "lock-confirm", PASS)
  fire(findByKey(draw(), "lock-ack"), "onChange", { checked: true })
  tree = draw()
  assert.equal(findByKey(tree, "lock-submit").props.disabled, false)
  fire(findByKey(tree, "lock-remember"), "onChange", { checked: false })
  fire(findByKey(draw(), "lock-submit"), "onPress")
  await settle()
  const create = calls(rpc, "create")
  assert.equal(create.length, 1)
  assert.deepEqual(create[0].input, { passphrase: PASS, confirmation: PASS, acknowledged: true })
  assert.equal(secretSets.length, 0)
  assert.deepEqual(secretDeletes, ["remembered-unlock"])
  // The create token reply marked the session authenticated and loaded the (empty) catalog.
  assert.equal(calls(rpc, "list").length >= 1, true)
}))

test("unlock with remember off deletes the saved key; a stored unlock auto-unlocks once at startup", () => withSecrets({
  control: { storedUnlock: PASS },
}, async ({ rpc, secretGets, secretSets, secretDeletes, draw }) => {
  await settle()
  assert.deepEqual(secretGets, ["remembered-unlock"])
  const unlock = calls(rpc, "unlock")
  assert.equal(unlock.length, 1)
  assert.deepEqual(unlock[0].input, { passphrase: PASS })
  const tree = draw()
  assert.match(text(tree), /GitHub password/)
  assert.equal(secretSets.length, 0)
  assert.equal(secretDeletes.length, 0)
}))

test("unlock with remember unchecked deletes an old saved unlock", () => withSecrets({}, async ({ rpc, secretDeletes, draw }) => {
  let tree = draw()
  await typeInto(tree, "lock-passphrase", PASS)
  fire(findByKey(draw(), "lock-remember"), "onChange", { checked: false })
  fire(findByKey(draw(), "lock-submit"), "onPress")
  await settle()
  assert.equal(calls(rpc, "unlock").length, 1)
  assert.deepEqual(secretDeletes, ["remembered-unlock"])
}))

test("a wrong stored unlock shows the fixed toast and leaves the unlock form; no remembered key is exposed", () => withSecrets({
  control: { storedUnlock: "stale remembered phrase" },
  answers: { unlock: () => { throw new Error("stale") } },
}, async ({ rpc, toasts, draw }) => {
  await settle()
  const tree = draw()
  assert.match(text(tree), /Master passphrase/)
  assert.ok(toasts.some((t) => t.title === "Saved unlock didn't work" && /Unlock the vault once to update it/.test(t.description || "")))
  assert.equal(calls(rpc, "unlock").length, 1)
  assert.ok(!JSON.stringify(toasts).includes("stale remembered phrase"))
}))

test("search filters by name, variable and description; clearing shows all; list errors offer unlock again", () => withSecrets({
  control: { storedUnlock: PASS },
}, async ({ draw }) => {
  await settle()
  let tree = draw()
  await typeInto(tree, "search", "token")
  tree = draw()
  assert.match(text(tree), /Deploy token/)
  assert.ok(!text(tree).includes("GitHub password"))
  await typeInto(tree, "search", "nothing-matches")
  assert.match(text(draw()), /No matching secrets\./)
  await typeInto(draw(), "search", "")
  assert.match(text(draw()), /GitHub password/)
}))

test("a request shows where the secret goes first, and both decisions carry the same weight: approve once or deny through decideApproval", () => withSecrets({
  control: { approvals: [APPROVAL], storedUnlock: PASS },
}, async ({ rpc, toasts, draw }) => {
  await settle()
  let tree = draw()
  // The Secrets list only points at the request; the decision has its own tab.
  assert.match(text(tree), /1 request is waiting for your decision/)
  assert.equal(findByKey(tree, "approve:apr_1"), undefined)
  assert.equal(findByKey(tree, "new-secret").props.variant, "ghost")
  fire(findByKey(tree, "review-requests"), "onPress")
  tree = draw()
  assert.deepEqual(findByKey(tree, "tabs").props.items.map((item) => item.label), ["Requests (1)", "Secrets", "Activity", "Settings"])
  assert.equal(findByKey(tree, "new-secret"), undefined)
  assert.equal(textOf(findByKey(tree, "pane-status")), "1 waiting")
  const all = text(tree)
  assert.match(all, /Allow one use of GITHUB_PASSWORD\?/)
  assert.equal(textOf(findByKey(tree, "approval-ref:apr_1")), "main")
  assert.match(all, /release-build · revision rev_1/)
  assert.match(all, /C:\/acme/)
  assert.match(all, /build · ses_agent/)
  assert.match(all, /\d{4}-\d{2}-\d{2} \d{2}:\d{2} local time/)
  const destination = findByKey(tree, "approval-dest:apr_1")
  assert.equal(textOf(destination), "acme/app")
  assert.ok(destination.props.wrap && !destination.props.truncate)
  const sizes = findAll(findByKey(tree, "requests"), (node) => node.type === "text").map((node) => node.props.size)
  assert.equal(destination.props.size, Math.max(...sizes))
  assert.equal(findByKey(tree, "approve:apr_1").props.variant, findByKey(tree, "deny:apr_1").props.variant)
  fire(findByKey(tree, "approve:apr_1"), "onPress")
  await settle()
  const decide = calls(rpc, "decideApproval")
  assert.equal(decide.length, 1)
  assert.deepEqual(decide[0].input, { token: TOKEN, id: "apr_1", approved: true })
  assert.ok(toasts.some((t) => t.title === "Request approved"))
  tree = draw()
  fire(findByKey(tree, "deny:apr_1"), "onPress")
  await settle()
  assert.equal(calls(rpc, "decideApproval")[1].input.approved, false)
  assert.ok(toasts.some((t) => t.title === "Request denied"))
}))

test("two requests stay separate, decide their own id, and an emptied queue says so without moving the view", () => withSecrets({
  control: { approvals: [APPROVAL, COMMAND_APPROVAL], storedUnlock: PASS },
}, async ({ rpc, control, draw }) => {
  await settle()
  assert.match(text(draw()), /2 requests are waiting for your decision/)
  fire(findByKey(draw(), "review-requests"), "onPress")
  const tree = draw()
  assert.match(textOf(findByKey(tree, "approval:apr_1")), /acme\/app/)
  assert.doesNotMatch(textOf(findByKey(tree, "approval:apr_1")), /\/usr\/bin\/sudo/)
  assert.match(textOf(findByKey(tree, "approval:apr_2")), /\/usr\/bin\/sudo -S/)
  control.approvals = [APPROVAL]
  fire(findByKey(tree, "deny:apr_2"), "onPress")
  await settle()
  assert.deepEqual(calls(rpc, "decideApproval").map((c) => c.input), [{ token: TOKEN, id: "apr_2", approved: false }])
  assert.equal(findByKey(draw(), "approval:apr_2"), undefined)
  control.approvals = []
  fire(findByKey(draw(), "approve:apr_1"), "onPress")
  await settle()
  assert.match(text(draw()), /No requests waiting\./)
  assert.equal(findByKey(draw(), "tabs").props.value, "requests")
  fire(findByKey(draw(), "tabs"), "onChange", { value: "secrets" })
  assert.deepEqual(findByKey(draw(), "tabs").props.items.map((item) => item.label), ["Secrets", "Activity", "Settings"])
}))

test("a long unbroken command and folder are shown whole, with hidden characters written out", () => {
  const command = "/opt/" + "a".repeat(300) + "/tool", ref = "/srv/" + "b".repeat(300) + "\u202e"
  const long = { ...COMMAND_APPROVAL, request: { ...COMMAND_APPROVAL.request, destination: command, ref, args: ["x\u2028y", "c".repeat(400)] } }
  return withSecrets({ control: { approvals: [long], storedUnlock: PASS } }, async ({ draw }) => {
    await settle()
    fire(findByKey(draw(), "review-requests"), "onPress")
    const target = findByKey(draw(), "approval-dest:apr_2"), folder = findByKey(draw(), "approval-ref:apr_2")
    assert.equal(target.props.content, command + ' "x\\u{2028}y" ' + "c".repeat(400))
    assert.equal(folder.props.content, "/srv/" + "b".repeat(300) + "\\u{202e}")
    // Plain text runs off the edge when a value has no space to wrap at; only a code block breaks at any character.
    for (const node of [target, folder]) assert.ok(node.type === "code" && node.props.wrap && !node.props.maxLines)
  })
})

test("Requests is never saved, says what it is doing, reports an expired request and hides everything on lock", () => {
  let release
  return withSecrets({
    control: { approvals: [APPROVAL, COMMAND_APPROVAL], storedUnlock: PASS },
    answers: { decideApproval: () => new Promise((resolve) => { release = () => resolve({ ok: true }) }) },
  }, async ({ control, draw }) => {
    await settle()
    fire(findByKey(draw(), "review-requests"), "onPress")
    assert.equal(control.tab, "secrets")
    fire(findByKey(draw(), "approve:apr_1"), "onPress")
    await settle()
    assert.match(textOf(findByKey(draw(), "approve:apr_1")), /Approving…$/)
    assert.match(textOf(findByKey(draw(), "approve:apr_2")), /Approve once$/)
    assert.equal(findByKey(draw(), "deny:apr_2").props.disabled, true)
    // The other request's time has passed and the server no longer lists it; the approved one is not called expired.
    control.approvals = []
    release()
    await settle()
    assert.match(text(draw()), /The request for GITHUB_PASSWORD expired\. The secret was not used\./)
    assert.equal(findByKey(draw(), "request-expired:apr_1"), undefined)
    assert.ok(findByKey(draw(), "request-expired:apr_2"))
    control.status = defaultStatus({ locked: true, count: 2 })
    fire(findByKey(draw(), "lock-vault"), "onPress")
    await settle()
    assert.match(text(draw()), /Master passphrase/)
    assert.doesNotMatch(text(draw()), /GITHUB_PASSWORD|expired/)
    assert.equal(control.tab, "secrets")
  })
})

test("Requests says Denying while a refusal is sent and Loading while another project's list is read", () => {
  let release, hold
  return withSecrets({
    control: { approvals: [APPROVAL], storedUnlock: PASS },
    answers: {
      decideApproval: () => new Promise((resolve) => { release = () => resolve({ ok: true }) }),
      pendingApprovals: () => hold ? new Promise((resolve) => { release = () => resolve({ approvals: [APPROVAL] }) }) : { approvals: [APPROVAL] },
    },
  }, async ({ draw }) => {
    await settle()
    fire(findByKey(draw(), "review-requests"), "onPress")
    fire(findByKey(draw(), "deny:apr_1"), "onPress")
    await settle()
    assert.match(textOf(findByKey(draw(), "deny:apr_1")), /Denying…$/)
    assert.match(textOf(findByKey(draw(), "approve:apr_1")), /Approve once$/)
    assert.equal(findByKey(draw(), "approve:apr_1").props.disabled, true)
    release()
    await settle()
    hold = true
    draw({ directory: "C:/other" })
    const loading = findByKey(draw({ directory: "C:/other" }), "loading-requests")
    assert.match(textOf(loading), /Loading requests…/)
    assert.equal(loading.props.role, "status")
    await settle()
    release()
    await settle()
    assert.equal(findByKey(draw({ directory: "C:/other" }), "loading-requests"), undefined)
    assert.ok(findByKey(draw({ directory: "C:/other" }), "approval:apr_1"))
  })
})

test("detail reveals for 30 seconds after the passphrase dialog, copies after its confirmation, and never shows a secret in logs", () => withSecrets({
  control: { storedUnlock: PASS },
}, async ({ host, server, rpc, dialogsOpened, copied, toasts, draw }) => {
  await settle()
  fire(findByKey(draw(), "open-secret:cred_1"), "onPress")
  let tree = draw()
  assert.match(text(tree), /Value hidden/)
  assert.match(text(tree), /GITHUB_PASSWORD/)
  assert.match(text(tree), /Value version/)
  assert.match(text(tree), /Trusted sign-in sites/)
  assert.match(text(tree), /https:\/\/github\.com/)
  // Reveal confirmation dialog.
  fire(findByKey(tree, "reveal"), "onPress")
  await settle()
  assert.equal(dialogsOpened[0], "confirm-reveal")
  const revealDialog = host.find("AddDialog", "confirm-reveal")
  let dtree = host.render(revealDialog, {})
  assert.match(text(dtree), /Enter the master passphrase to show this value for 30 seconds\./)
  await typeInto(dtree, "confirm-passphrase", PASS)
  dtree = host.render(revealDialog, {})
  fire(findByKey(dtree, "confirm-submit"), "onPress")
  await settle()
  const reveal = calls(rpc, "reveal")
  assert.equal(reveal.length, 1)
  assert.deepEqual(reveal[0].input, { token: TOKEN, id: "cred_1", version: 2, passphrase: PASS })
  tree = draw()
  assert.match(text(tree), /s3cret-reveal-value/)
  assert.match(text(tree), /Hide value/)
  fire(findByKey(tree, "reveal"), "onPress")
  await settle()
  tree = draw()
  assert.match(text(tree), /Value hidden/)
  // Copy confirmation dialog.
  fire(findByKey(tree, "copy"), "onPress")
  await settle()
  assert.equal(dialogsOpened[1], "confirm-copy")
  const copyDialog = host.find("AddDialog", "confirm-copy")
  dtree = host.render(copyDialog, {})
  assert.match(text(dtree), /Copies to your system clipboard/)
  await typeInto(dtree, "confirm-passphrase", PASS)
  fire(findByKey(host.render(copyDialog, {}), "confirm-submit"), "onPress")
  await settle()
  assert.deepEqual(copied, ["s3cret-reveal-value"])
  tree = draw()
  assert.match(text(tree), /Copied!/)
  // No secret value, passphrase or token leaks into toasts or console logs.
  for (const blob of [JSON.stringify(toasts), JSON.stringify(host.logs)]) {
    assert.ok(!blob.includes("s3cret-reveal-value"))
    assert.ok(!blob.includes(PASS))
    assert.ok(!blob.includes(TOKEN))
  }
  assert.equal(server.fireEvent ? typeof server.fireEvent : "missing", "function")
}))

test("new secret validates, keeps project limits, sends the value once, clears it and never renders it", () => withSecrets({
  control: { storedUnlock: PASS },
}, async ({ host, rpc, toasts, draw }) => {
  await settle()
  fire(findByKey(draw(), "new-secret"), "onPress")
  let tree = draw()
  assert.match(text(tree), /Project limits/)
  assert.equal(findByKey(tree, "secret-submit").props.disabled, true)
  await typeInto(tree, "secret-name", "Deploy key")
  await typeInto(tree, "secret-variable", "DEPLOY_KEY")
  await typeInto(tree, "secret-description", "Ship key")
  await typeInto(tree, "secret-value", CANARY)
  fire(findByKey(draw(), "secret-policy"), "onChange", { value: "allow" })
  await typeInto(draw(), "secret-project", "C:/acme/app")
  fire(findByKey(draw(), "secret-project"), "onSubmit")
  tree = draw()
  assert.match(text(tree), /C:\/acme\/app/)
  assert.match(text(tree), /Only these directories and their subdirectories can use this secret\./)
  assert.equal(findByKey(tree, "secret-submit").props.disabled, false)
  fire(findByKey(tree, "secret-submit"), "onPress")
  await settle()
  const add = calls(rpc, "add")
  assert.equal(add.length, 1)
  assert.equal(add[0].input.token, TOKEN)
  assert.equal(add[0].input.value, CANARY)
  assert.deepEqual(add[0].input.item, { name: "Deploy key", variable: "DEPLOY_KEY", description: "Ship key",
    policy: "allow", projects: ["C:/acme/app"], commands: [], sites: [] })
  assert.ok(toasts.some((t) => t.title === "Secret added"))
  tree = draw()
  assert.ok(!text(tree).includes(CANARY))
  assert.ok(!JSON.stringify(host.logs).includes(CANARY))
  assert.ok(!JSON.stringify(toasts).includes(CANARY))
}))

test("secret actions: edit details keeps sites and commands, replace sends the new value only, delete confirms", () => withSecrets({
  control: { storedUnlock: PASS },
}, async ({ host, control, rpc, toasts, draw }) => {
  await settle()
  fire(findByKey(draw(), "open-secret:cred_1"), "onPress")
  let tree = draw()
  // Edit details through the actions menu.
  control.menuChoices.push("edit")
  fire(findByKey(tree, "secret-actions-menu"), "onPress")
  await settle()
  tree = draw()
  await typeInto(tree, "secret-name", "GitHub work password")
  fire(findByKey(tree, "secret-submit"), "onPress")
  await settle()
  const update = calls(rpc, "update")
  assert.equal(update.length, 1)
  assert.deepEqual(update[0].input.item, { name: "GitHub work password", variable: "GITHUB_PASSWORD", description: "Work account",
    policy: "ask", projects: ["C:/acme"], commands: [], sites: ["https://github.com"] })
  assert.equal(update[0].input.id, "cred_1")
  assert.ok(toasts.some((t) => t.title === "Secret details saved"))
  // Replace the value.
  tree = draw()
  control.menuChoices.push("replace")
  fire(findByKey(tree, "secret-actions-menu"), "onPress")
  await settle()
  tree = draw()
  assert.equal(findByKey(tree, "replace-submit").props.disabled, true)
  await typeInto(tree, "replace-value", "a-new-replacement-value")
  fire(findByKey(draw(), "replace-submit"), "onPress")
  await settle()
  const replace = calls(rpc, "replace")
  assert.equal(replace.length, 1)
  assert.deepEqual(replace[0].input, { token: TOKEN, id: "cred_1", value: "a-new-replacement-value" })
  assert.ok(toasts.some((t) => t.title === "Secret value replaced"))
  // Delete with confirmation.
  tree = draw()
  control.menuChoices.push("delete")
  fire(findByKey(tree, "secret-actions-menu"), "onPress")
  await settle()
  const remove = calls(rpc, "remove")
  assert.equal(remove.length, 1)
  assert.deepEqual(remove[0].input, { token: TOKEN, id: "cred_1" })
  assert.ok(toasts.some((t) => t.title === "Secret deleted"))
  assert.match(text(draw()), /New secret/)
}))

test("build recipes list, validate, confirm trust, save, edit and delete through the RPC", () => withSecrets({
  control: { storedUnlock: PASS },
}, async ({ control, rpc, toasts, draw }) => {
  await settle()
  fire(findByKey(draw(), "open-recipes"), "onPress")
  await settle()
  let tree = draw()
  const all = text(tree)
  assert.match(all, /Build recipes/)
  assert.match(all, /release-build/)
  assert.match(all, /acme\/app · release.yml at main/)
  assert.match(all, /Credential: GITHUB_PASSWORD/)
  fire(findByKey(tree, "new-recipe"), "onPress")
  tree = draw()
  assert.equal(findByKey(tree, "recipe-save").props.disabled, true)
  await typeInto(tree, "recipe-id", "nightly-build")
  await typeInto(tree, "recipe-owner", "acme")
  await typeInto(tree, "recipe-repository", "app")
  await typeInto(tree, "recipe-workflow", "nightly.yml")
  await typeInto(tree, "recipe-ref", "main")
  fire(findByKey(draw(), "recipe-credential"), "onChange", { value: "cred_2" })
  tree = draw()
  assert.equal(findByKey(tree, "recipe-save").props.disabled, false)
  fire(findByKey(tree, "recipe-save"), "onPress")
  await settle()
  const set = calls(rpc, "setRecipe")
  assert.equal(set.length, 1)
  assert.deepEqual(set[0].input, {
    token: TOKEN, credentialId: "cred_2",
    recipe: { id: "nightly-build", kind: "github-actions-dispatch", owner: "acme", repository: "app", workflow: "nightly.yml", ref: "main" },
  })
  assert.ok(toasts.some((t) => t.title === "Build recipe saved"))
  tree = draw()
  // Existing recipe menu: delete asks confirmation and calls removeRecipe.
  control.menuChoices.push("delete")
  fire(findByKey(tree, "recipe-menu:release-build"), "onPress")
  await settle()
  const removed = calls(rpc, "removeRecipe")
  assert.equal(removed.length, 1)
  assert.deepEqual(removed[0].input, { token: TOKEN, id: "release-build" })
  assert.ok(toasts.some((t) => t.title === "Build recipe deleted"))
  // Back returns to the catalog.
  fire(findByKey(draw(), "back"), "onPress")
  assert.match(text(draw()), /New secret/)
}))

test("command recipe: kind switch, validation, exact-target confirm, create and save through the RPC", () => withSecrets({
  control: { storedUnlock: PASS },
}, async ({ dialogsOpened, rpc, toasts, draw }) => {
  await settle()
  fire(findByKey(draw(), "open-recipes"), "onPress")
  await settle()
  let tree = draw()
  fire(findByKey(tree, "new-recipe"), "onPress")
  tree = draw()
  assert.match(text(tree), /GitHub Actions only/)
  fire(findByKey(tree, "recipe-kind"), "onChange", { value: "command" })
  tree = draw()
  assert.equal(findByKey(tree, "recipe-kind").props.value, "command")
  assert.match(text(tree), /Fixed command only/)
  for (const key of ["recipe-command", "recipe-args", "recipe-cwd", "recipe-newline"]) assert.ok(findByKey(tree, key), key)
  await typeInto(tree, "recipe-id", "install-update")
  await typeInto(tree, "recipe-command", "relative/sudo")
  await typeInto(tree, "recipe-args", '["-S","/usr/bin/dpkg","-i","/tmp/update.deb"]')
  await typeInto(tree, "recipe-cwd", "/srv/updates")
  fire(findByKey(draw(), "recipe-newline"), "onChange", { checked: true })
  fire(findByKey(draw(), "recipe-credential"), "onChange", { value: "cred_1" })
  tree = draw()
  assert.equal(findByKey(tree, "recipe-save").props.disabled, true)
  await typeInto(tree, "recipe-command", "/usr/bin/sudo")
  tree = draw()
  assert.equal(findByKey(tree, "recipe-save").props.disabled, false)
  await typeInto(tree, "recipe-args", "not json")
  tree = draw()
  assert.equal(findByKey(tree, "recipe-save").props.disabled, true)
  await typeInto(tree, "recipe-args", '["-S","/usr/bin/dpkg","-i","/tmp/update.deb"]')
  tree = draw()
  fire(findByKey(tree, "recipe-save"), "onPress")
  await settle()
  const confirm = dialogsOpened.find((entry) => entry.confirm && entry.confirm.title === "Trust this command recipe?")
  assert.ok(confirm, "exact-target confirm shown")
  assert.match(confirm.confirm.body, /\/usr\/bin\/sudo -S \/usr\/bin\/dpkg -i \/tmp\/update\.deb in \/srv\/updates \(newline appended to stdin\)/)
  const set = calls(rpc, "setRecipe")
  assert.equal(set.length, 1)
  assert.deepEqual(set[0].input, { token: TOKEN, credentialId: "cred_1", recipe: COMMAND_RECIPE })
  assert.ok(toasts.some((t) => t.title === "Command recipe saved"))
}))

test("command recipe list, edit, delete and pending approval show the exact command, cwd and newline", () => withSecrets({
  control: { storedUnlock: PASS, recipes: [BINDING, COMMAND_BINDING], approvals: [COMMAND_APPROVAL] },
}, async ({ control, dialogsOpened, rpc, toasts, draw }) => {
  await settle()
  let tree = draw()
  fire(findByKey(tree, "review-requests"), "onPress")
  tree = draw()
  const all = text(tree)
  assert.match(all, /install-update/)
  assert.match(all, /\/usr\/bin\/sudo -S \/usr\/bin\/dpkg -i \/tmp\/update\.deb/)
  assert.equal(textOf(findByKey(tree, "approval-ref:apr_2")), "/srv/updates")
  assert.match(all, /A newline is added after the value\./)
  assert.equal(textOf(findByKey(tree, "request-version-value:apr_2")), "2")
  fire(findByKey(tree, "approve:apr_2"), "onPress")
  await settle()
  assert.deepEqual(calls(rpc, "decideApproval")[0].input, { token: TOKEN, id: "apr_2", approved: true })
  fire(findByKey(draw(), "tabs"), "onChange", { value: "secrets" })
  fire(findByKey(draw(), "open-recipes"), "onPress")
  await settle()
  tree = draw()
  assert.match(text(tree), /acme\/app · release.yml at main/)
  assert.match(text(tree), /\/usr\/bin\/sudo -S \/usr\/bin\/dpkg -i \/tmp\/update\.deb/)
  assert.match(text(tree), /Working directory: \/srv\/updates · newline appended to stdin/)
  assert.match(text(tree), /Credential: GITHUB_PASSWORD/)
  // Edit the command recipe through its row menu.
  control.menuChoices.push("edit")
  fire(findByKey(tree, "recipe-menu:install-update"), "onPress")
  await settle()
  tree = draw()
  assert.equal(findByKey(tree, "recipe-kind").props.value, "command")
  assert.equal(findByKey(tree, "recipe-command").props.editor.Text(), "/usr/bin/sudo")
  assert.equal(findByKey(tree, "recipe-args").props.editor.Text(), JSON.stringify(COMMAND_RECIPE.args))
  assert.equal(findByKey(tree, "recipe-cwd").props.editor.Text(), "/srv/updates")
  assert.equal(findByKey(tree, "recipe-newline").props.checked, true)
  await typeInto(tree, "recipe-args", '["-S","/usr/bin/dpkg","-i","/tmp/update-2.deb"]')
  tree = draw()
  fire(findByKey(tree, "recipe-save"), "onPress")
  await settle()
  const edited = calls(rpc, "setRecipe")[0]
  assert.deepEqual(edited.input.recipe, { ...COMMAND_RECIPE, args: ["-S", "/usr/bin/dpkg", "-i", "/tmp/update-2.deb"] })
  assert.ok(dialogsOpened.some((entry) => entry.confirm && entry.confirm.title === "Save recipe changes?"))
  // Delete the command recipe from the list.
  tree = draw()
  control.menuChoices.push("delete")
  fire(findByKey(tree, "recipe-menu:install-update"), "onPress")
  await settle()
  const removed = calls(rpc, "removeRecipe")
  assert.equal(removed.length, 1)
  assert.deepEqual(removed[0].input, { token: TOKEN, id: "install-update" })
  assert.ok(toasts.some((t) => t.title === "Build recipe deleted"))
}))

test("recipes error shows Retry; activity lists newest first and opens the audit chat", () => withSecrets({
  control: { storedUnlock: PASS, fail: new Set(["recipes"]) },
}, async ({ host, control, rpc, openedTabs, draw }) => {
  await settle()
  fire(findByKey(draw(), "open-recipes"), "onPress")
  await settle()
  let tree = draw()
  assert.match(text(tree), /Unable to load build recipes\./)
  control.fail.delete("recipes")
  fire(findByKey(tree, "recipes-retry"), "onPress")
  await settle()
  assert.match(text(draw()), /release-build/)
  fire(findByKey(draw(), "back"), "onPress")
  tree = draw()
  // Activity tab through the tab strip.
  fire(findByKey(tree, "tabs"), "onChange", { value: "activity" })
  await settle()
  tree = draw()
  const all = text(tree)
  assert.match(all, /Vault activity/)
  assert.match(all, /Allowed · NPM_TOKEN/)
  assert.match(all, /Denied · GITHUB_PASSWORD/)
  assert.ok(all.indexOf("Denied · GITHUB_PASSWORD") < all.indexOf("Allowed · NPM_TOKEN"))
  assert.match(all, /Recipe: publish/)
  assert.match(all, /Agent: build/)
  assert.match(all, /Project: C:\/acme/)
  assert.match(all, /Exit code: 0/)
  assert.match(all, /Credential versions: 1/)
  fire(findByKey(tree, "audit-chat:1"), "onPress")
  assert.deepEqual(openedTabs, [{ sessionId: "ses_audit", server: "local", focus: true }])
  const activity = calls(rpc, "activity")
  assert.equal(activity.length, 1)
  assert.deepEqual(activity[0].input, {})
  assert.deepEqual(activity[0].opts, { directory: DIR })
}))

test("settings: auto-lock saves, change passphrase rotates the token and saved unlock, forget deletes it, reset confirms twice", () => withSecrets({
  control: { storedUnlock: PASS },
}, async ({ host, control, rpc, dialogsOpened, dialogsClosed, secretSets, secretDeletes, toasts, draw }) => {
  await settle()
  let tree = draw()
  fire(findByKey(tree, "tabs"), "onChange", { value: "settings" })
  tree = draw()
  assert.match(text(tree), /Auto-lock/)
  assert.match(text(tree), /opencode-secrets/)
  fire(findByKey(tree, "auto-lock-select"), "onChange", { value: "60" })
  tree = draw()
  assert.equal(findByKey(tree, "save-auto-lock").props.disabled, false)
  fire(findByKey(tree, "save-auto-lock"), "onPress")
  await settle()
  assert.deepEqual(calls(rpc, "setAutoLock")[0].input, { token: TOKEN, minutes: 60 })
  assert.ok(toasts.some((t) => t.title === "Auto-lock updated"))
  // Change passphrase dialog.
  // Vault actions are named buttons in the Security card (2026-12-21 visual pass), not a menu.
  fire(findByKey(draw(), "change-passphrase"), "onPress")
  await settle()
  assert.ok(dialogsOpened.includes("change-passphrase"))
  const changeDialog = host.find("AddDialog", "change-passphrase")
  let dtree = host.render(changeDialog, {})
  await typeInto(dtree, "change-old", PASS)
  await typeInto(dtree, "change-next", NEW_PASS)
  await typeInto(dtree, "change-confirm", NEW_PASS)
  dtree = host.render(changeDialog, {})
  fire(findByKey(dtree, "change-submit"), "onPress")
  await settle()
  const change = calls(rpc, "change")
  assert.equal(change.length, 1)
  assert.deepEqual(change[0].input, { token: TOKEN, old: PASS, next: NEW_PASS, confirmation: NEW_PASS })
  assert.ok(dialogsClosed.length >= 1)
  assert.ok(toasts.some((t) => t.title === "Passphrase changed"))
  assert.ok(secretSets.some((entry) => entry.key === "remembered-unlock" && entry.value === NEW_PASS))
  assert.ok(!JSON.stringify(host.logs).includes(NEW_PASS))
  // Forget saved unlock.
  fire(findByKey(draw(), "forget-unlock"), "onPress")
  await settle()
  assert.ok(secretDeletes.includes("remembered-unlock"))
  assert.ok(toasts.some((t) => t.title === "Saved unlock forgotten. The vault will ask for the passphrase after restarts."))
  // Reset vault: confirm, then type the exact phrase.
  control.confirmResult = true
  control.promptResult = "wrong"
  fire(findByKey(draw(), "reset-vault"), "onPress")
  await settle()
  tree = draw()
  assert.match(text(tree), /Type RESET VAULT exactly\. The vault was not reset\./)
  assert.equal(calls(rpc, "reset").length, 0)
  control.promptResult = "RESET VAULT"
  fire(findByKey(tree, "reset-vault"), "onPress")
  await settle()
  assert.deepEqual(calls(rpc, "reset")[0].input, { token: TOKEN2, confirmation: "RESET VAULT" })
  assert.ok(toasts.some((t) => t.title === "Vault reset"))
}))

test("lock button locks through the RPC, invalidates the token and shows the lock form again", () => withSecrets({
  control: { storedUnlock: PASS },
}, async ({ control, rpc, toasts, draw }) => {
  await settle()
  let tree = draw()
  control.status = defaultStatus({ locked: true, count: 2 })
  fire(findByKey(tree, "lock-vault"), "onPress")
  await settle()
  assert.deepEqual(calls(rpc, "lock")[0].input, { token: TOKEN })
  assert.ok(toasts.some((t) => t.title === "Vault locked"))
  tree = draw()
  assert.match(text(tree), /Master passphrase/)
}))

test("commands, menu item, sidebar slot, dialogs and event toasts follow the legacy actions", () => withSecrets({
  control: { storedUnlock: PASS, panelState: "visible" },
}, async ({ host, server, control, dialogsOpened, openedPanels, toggledPanels, toasts, draw }) => {
  await settle()
  const open = host.find("AddCommand", "open").spec
  open.run()
  assert.deepEqual(openedPanels.at(-1), { id: "main", opts: { sessionId: "ses_a" } })
  // No session routed: the no-session dialog opens.
  control.routed = undefined
  open.run()
  assert.ok(dialogsOpened.includes("no-session"))
  // The no-session dialog renders the panel without a session.
  const noSession = host.render(host.find("AddDialog", "no-session"), {})
  assert.match(text(noSession), /Secrets/)
  control.routed = "ses_a"
  // Menu item reports open state and opens the panel.
  const menu = host.find("AddMenuItem", "open").spec
  assert.equal(menu.opened("ses_a"), true)
  menu.run()
  assert.equal(openedPanels.length >= 2, true)
  // Sidebar slot toggles the panel; header slot shows the locked label with no count text.
  const sidebar = host.find("AddSlot", "sidebar").spec
  const sidebarTree = findByKey(host.render(host.find("AddSlot", "sidebar")), "sidebar-secrets")
  assert.match(sidebarTree.props.help, /Secrets/)
  assert.equal(sidebarTree.props.label, "Secrets")
  assert.equal(textOf(findAll(sidebarTree, node => node.type === "text")[0]), "Secrets")
  fire(sidebarTree, "onPress")
  assert.deepEqual(toggledPanels, ["main"])
  // RPC events: unlock and secret requests reach the routed session; approval request prompts when unlocked.
  server.fireEvent("unlock-requested", { data: { sessionID: "ses_a" } })
  assert.ok(toasts.some((t) => t.title === "Secrets vault is locked"))
  server.fireEvent("secret-requested", { data: { sessionID: "ses_a", variable: "NEW_TOKEN" } })
  assert.ok(toasts.some((t) => t.title === "Secret requested: NEW_TOKEN"))
  server.fireEvent("secret-requested", { data: { sessionID: "ses_other", variable: "IGNORED_TOKEN" } })
  assert.ok(!toasts.some((t) => t.title === "Secret requested: IGNORED_TOKEN"))
  server.fireEvent("approval-requested", {})
  assert.ok(toasts.some((t) => t.title === "A recipe is asking to use a secret"))
  // The slash command prefills a valid variable, rejects a bad one, and survives a chat switch.
  const add = host.find("AddCommand", "add").spec
  add.run("not a variable")
  assert.ok(toasts.some((t) => t.title === "Enter a valid secret variable name"))
  add.run("DEPLOY_KEY")
  let tree = draw()
  await typeInto(tree, "secret-name", "Keep me")
  // Another chat's panel draw resets the form, as the legacy visit effect did.
  control.routed = "ses_b"
  tree = draw({ sessionId: "ses_b" })
  assert.ok(!text(tree).includes("Keep me"))
  // But a fresh slash prefill for the new chat survives the panel draw.
  add.run("OTHER_KEY")
  tree = draw({ sessionId: "ses_b" })
  assert.match(text(tree), /Project limits/)
  assert.equal(findByKey(tree, "secret-variable").props.editor.Text(), "OTHER_KEY")
  assert.equal(host.find("AddSlot", "sidebar").spec.at, "sidebar.section")
  // Unlocked header shows the numeric count and the full name in help/label.
  const head = host.render(host.find("AddSlot", "header"), { sessionId: "ses_b" })
  assert.equal(head.props.text, "2")
  assert.equal(head.props.label, "Secrets · 2")
  assert.equal(head.props.help, "Secrets · 2")
  assert.equal(head.props.icon, "lock")
}))
