// Run against an already built bundle: node tests/check-gui-bundle.mjs <bundle>
// Checks the compiled GUI with mocked host APIs, without starting Desktop.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import * as solid from "solid-js/dist/solid.js"

const registryNames = ["Command", "MenuItem", "Panel", "Slot", "Style"]
const registries = Object.fromEntries(registryNames.map((name) => [name, Symbol(name)]))
const fakeGui = { ...registries, Plugin: { define: (definition) => definition }, Store: { global: (schema, initial) => ({ schema, initial }) } }
const effects = []
const timeouts = new Map()
let timerID = 0
let poll
const fakeSolid = {
  createSignal: (initial) => {
    let value = initial
    return [() => value, (next) => { value = typeof next === "function" ? next(value) : next }]
  },
  createEffect: (effect) => effects.push(effect), createMemo: (read) => read, onCleanup: () => {}, untrack: (fn) => fn(),
}
const hostModules = {
  "@opencode/plugin/gui": fakeGui,
  "@opencode/plugin/rpc": { Rpc: { define: (definition) => definition } },
  effect: { Schema: { Struct: (fields) => fields, Literals: (values) => values } },
  "solid-js": fakeSolid,
  "solid-js/web": {
    createComponent: (render, props) => render(props),
    memo: (read) => read,
    template: () => () => { throw new Error("This registry-only test does not render the DOM.") },
    delegateEvents: () => {},
  },
}
const exports = {}
const file = process.argv[2] ?? "dist/gui-experimental.cjs"
const sandbox = {
  exports,
  require(name) {
    assert.ok(Object.hasOwn(hostModules, name), `unexpected window dependency: ${name}`)
    return hostModules[name]
  },
  AbortController,
  setInterval: (fn) => { poll = fn; return 0 },
  clearInterval: () => {},
  setTimeout: (fn) => { timeouts.set(++timerID, fn); return timerID },
  clearTimeout: (id) => { timeouts.delete(id) },
}
const bundle = readFileSync(file, "utf8")
vm.runInNewContext(bundle, sandbox, { filename: file })
assert.deepEqual(Object.keys(exports.default.stores.ui.schema), ["tab"], "persistent store may contain only the tab")

const items = Object.fromEntries(registryNames.map((name) => [name, []]))
const session = { id: "ses_fixture", visit: {}, directory: "fixture-project" }
let current = session
const hits = { panel: 0, dialog: 0, invalid: 0, status: 0 }
const stop = exports.default.setup({
  id: "opencode-secrets",
  client: { rpc: () => ({ status: async () => {
    hits.status++
    return { initialized: true, locked: true, count: 0, idleMinutes: 0, retrySeconds: 0 }
  } }) },
  ui: {},
  sessions: { current: () => current },
  dialogs: { open: () => { hits.dialog++; return { close() {} } } },
  layout: { state: () => "closed", open: (id, target, options) => {
    assert.equal(id, "opencode-secrets:main")
    assert.equal(target, session)
    assert.equal(options.background, true)
    hits.panel++
  } },
  toast: { show: ({ variant }) => { assert.equal(variant, "error"); hits.invalid++ } },
  add: (registry, item) => items[registry.description].push(item),
})
try {
  const [panel] = items.Panel
  assert.equal(panel.region, "side")
  assert.equal(panel.width, 560)
  assert.equal(panel.mobile.kind, "menu")
  const opened = panel.list({ open: ["main"] })
  assert.equal(opened[0].title, "Secrets")
  assert.equal(opened[0], panel.list({ open: ["main"] })[0], "panel tab must be reused")
  assert.equal(panel.list({ open: [] }).length, 0)
  assert.equal(items.Slot[0].at, "session.header")
  assert.match(items.Style[0], /--v2-text-text-base/)
  const commands = new Map(items.Command.map((item) => {
    const command = typeof item === "function" ? item() : item
    return [command.id, command]
  }))
  assert.equal([...commands.keys()].sort().join(","), "add,lock,open,unlock")
  assert.equal(commands.get("open").bind, "mod+alt+shift+g")
  assert.equal(commands.get("add").slash.name, "secret")
  assert.equal(commands.get("add").slash.arguments, true)
  commands.get("open").run()
  assert.equal(items.MenuItem[0]().menu, "session.panel")
  items.MenuItem[0]().run()
  commands.get("add").run("CI_TOKEN")
  commands.get("add").run("CI_TOKEN extra")
  current = undefined
  commands.get("unlock").run()
  assert.deepEqual(hits, { panel: 3, dialog: 1, invalid: 1, status: 1 })
  console.log("GUI bundle registry: stable tab, mobile menu, header slot, 4 commands, 3 panel opens, 1 dialog fallback, invalid alias refused.")
} finally { stop() }

// Run the real compiled startup effect without clicking Open or Retry. An
// early RPC miss must not strand the header/panel in an unavailable state.
effects.length = 0
const updates = []
const signal = fakeSolid.createSignal
let readStatusSignal
let statusReads = 0
fakeSolid.createSignal = (initial) => {
  const [read, write] = signal(initial)
  return [() => {
    const value = read()
    if (readStatusSignal) {
      return readStatusSignal(value, ++statusReads)
    }
    return value
  }, (next) => { updates.push(next); return write(next) }]
}
const startupStatus = { initialized: false, locked: true, count: 0, idleMinutes: 0, retrySeconds: 0 }
const startupCalls = []
let unavailable = true
let activeSession = session
let header
const headerButton = (props) => props
const recover = exports.default.setup({
  id: "opencode-secrets",
  client: { rpc: () => ({ status: async (_input, options) => {
    startupCalls.push(options)
    if (unavailable) throw { type: "rpc.unavailable" }
    return startupStatus
  } }) },
  ui: { Button: headerButton },
  sessions: { current: () => activeSession },
  add(registry, item) { if (registry === registries.Slot && item.at === "session.header") header = item },
})
try {
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  const button = header.render({ session })
  assert.equal(button.children, "Secrets", "header must exist before status is ready")
  effects.at(-1)()
  await flush()
  assert.equal(timeouts.size, 1, "cold-start RPC miss schedules a retry")
  assert.ok(!updates.includes("Secrets service unavailable"))
  unavailable = false
  timeouts.values().next().value()
  await flush()
  assert.deepEqual(startupCalls.map((call) => call.location?.directory), [session.directory, session.directory])
  assert.equal(button.children, "Secrets · Locked", "startup must publish status without a user action")
  // Simulate the split read that failed in Desktop: the guard sees a status
  // but the nested JSX expression sees the signal after the location reset.
  readStatusSignal = (value, count) => {
    if (count !== 1) return undefined
    assert.equal(value?.initialized, false)
    assert.equal(value?.locked, true)
    return value
  }
  assert.equal(button.children, "Secrets · Locked")
  assert.equal(statusReads, 1, "header label must use one status snapshot")
  assert.equal(button.children, "Secrets", "a reset status leaves the header button visible")
  readStatusSignal = undefined
  unavailable = true
  poll()
  await flush()
  assert.equal(startupCalls.length, 3, "a steady-state poll makes exactly one request")
  assert.equal(timeouts.size, 0, "steady-state status must not use startup backoff")
  assert.equal(updates.at(-1), "Secrets service unavailable")
  assert.equal(button.children, "Secrets", "a steady-state RPC miss clears the old locked status")
  activeSession = { ...session, directory: "next-project" }
  effects.at(-1)()
  await flush()
  assert.equal(timeouts.size, 1, "a new location gets its own startup wait")
  const abandoned = startupCalls.at(-1).signal
  activeSession = { ...session, directory: "third-project" }
  effects.at(-1)()
  await flush()
  assert.equal(abandoned.aborted, true)
  assert.equal(timeouts.size, 1, "navigation cancels the superseded timer")
  const last = startupCalls.at(-1).signal
  recover()
  assert.equal(last.aborted, true)
  assert.equal(timeouts.size, 0, "unload cancels the last timer")
  console.log("GUI bundle cold startup: first-run status recovered without manual Retry.")
  console.log("GUI bundle header: visible before status, when locked, and after status reset.")
  console.log("GUI bundle retries: steady-state misses fail promptly; navigation and unload cancel pending waits.")
} finally { recover() }

// Exercise Solid's real Show lifecycle, intercepting the compiled lock form at
// the component boundary. The fake DOM only provides template/insert handles.
const panelBundle = {}
const lockForms = []
const panelTimers = new Map()
const node = () => {
  let child
  return { classList: { toggle() {} }, get firstChild() { return child ??= node() } }
}
const panelWeb = {
  ...hostModules["solid-js/web"],
  createComponent(Component, props) {
    if ("submit" in props && "retrySeconds" in props) { lockForms.push(props); return undefined }
    return solid.createComponent(Component, props)
  },
  template: () => node,
  effect: solid.createRenderEffect,
  insert(_parent, value) { if (typeof value === "function") solid.createRenderEffect(value) },
}
vm.runInNewContext(bundle, {
  ...sandbox,
  exports: panelBundle,
  require: (name) => name === "solid-js" ? solid : name === "solid-js/web" ? panelWeb : sandbox.require(name),
  document: { visibilityState: "visible", addEventListener() {}, removeEventListener() {} },
  setInterval(fn, ms) { panelTimers.set(ms, fn); return ms },
  clearInterval: (ms) => { panelTimers.delete(ms) },
}, { filename: file })

const [selectedSession, selectSession] = solid.createSignal(session)
const mutations = []
let replyStatus = startupStatus
let resolveNextStatus
let holdNextStatus = false
let resolveUnlock
let disposePanel
let stopPanel
const flushPanel = () => new Promise((resolve) => setImmediate(resolve))
try {
  solid.createRoot((dispose) => {
    disposePanel = dispose
    let panel
    stopPanel = panelBundle.default.setup({
      id: "opencode-secrets",
      client: { rpc: () => ({
        events: { on: () => () => {} },
        status: () => {
          if (holdNextStatus) {
            holdNextStatus = false
            return new Promise((resolve) => { resolveNextStatus = resolve })
          }
          return Promise.resolve(replyStatus)
        },
        create: async (_input, options) => { mutations.push(["create", options.location.directory]); return {} },
        unlock: (_input, options) => {
          mutations.push(["unlock", options.location.directory])
          return new Promise((resolve) => { resolveUnlock = resolve })
        },
      }) },
      ui: { Loader() {} },
      sessions: { current: selectedSession },
      stores: { ui: { value: { tab: "secrets" } } },
      add(registry, item) { if (registry === registries.Panel) panel = item },
    })
    panel.render({ get session() { return selectedSession() } })
  })
  await flushPanel()
  const firstRun = lockForms.at(-1)
  assert.equal(firstRun?.create, true, "first run mounts a create form")
  const input = () => ({ passphrase: "fixture-only", confirmation: "fixture-only", acknowledged: true })
  replyStatus = { ...replyStatus, retrySeconds: 3 }
  panelTimers.get(1000)()
  await flushPanel()
  assert.equal(lockForms.length, 1, "same-mode status poll must not remount the form")
  assert.equal(firstRun.retrySeconds, 3, "cooldown stays reactive")
  replyStatus = { ...startupStatus, initialized: true }
  holdNextStatus = true
  selectSession({ ...session, directory: "another-project", visit: {} })
  const stale = input()
  assert.equal(await firstRun.submit(stale), false, "submit from a removed form must not throw or dispatch")
  assert.equal(stale.passphrase, "")
  assert.deepEqual(mutations, [])
  resolveNextStatus(replyStatus)
  await flushPanel()
  const locked = lockForms.at(-1)
  assert.notEqual(locked, firstRun)
  assert.equal(locked.create, false, "returning vault mounts unlock, not create")
  assert.equal(await firstRun.submit(input()), false)
  assert.deepEqual(mutations, [])
  const unlocking = locked.submit(input())
  assert.deepEqual(mutations, [["unlock", "another-project"]])
  selectSession({ ...selectedSession(), id: "ses_next_fixture", visit: {} })
  resolveUnlock({ token: "A".repeat(43) })
  assert.equal(await unlocking, false, "late unlock response cannot grant a token to a different visit")
  assert.equal(await locked.submit(input()), false)
  assert.equal(mutations.length, 1)
  console.log("GUI bundle lock form: cooldown stays reactive; stale submits and late unlock responses are ignored.")
} finally {
  stopPanel?.()
  disposePanel?.()
}
