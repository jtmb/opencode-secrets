// Secrets' window half on OpenCode 2.6 (Psychoscript, contract 1.21). Card 12.5: the side panel (Secrets, Activity,
// Settings), the session header icon, the sidebar action, the launcher menu item and the open/lock/unlock/add
// commands. The vault and its tools stay in the server half (src/server.ts, src/rpc.ts); this window calls the
// opencode-secrets.vault RPC through Server.RpcAsync and keeps the remembered unlock in the host OS keychain through
// the Secrets service. Browser password fills are withdrawn on 2.6 (migration plan Q3 default).
"use strict"

const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const core = require("./lib/core")
const { createState } = require("./lib/state")
const { createPanel, confirmSecretDialog, changePassphraseDialog } = require("./lib/views")

const RPC_ID = "opencode-secrets.vault"
const PANEL = "main"
const LOCAL = { server: "local" }

function service(ctx, name) {
  try { return ctx.GetService(name) } catch (error) { return undefined }
}

module.exports = plugin.defineWindow(function (ctx) {
  const redraw = ctx.CreateSignal()
  const editors = {
    lockPassphrase: ctx.CreateEditor(""),
    lockConfirm: ctx.CreateEditor(""),
    search: ctx.CreateEditor(""),
    secretName: ctx.CreateEditor(""),
    secretVariable: ctx.CreateEditor(""),
    secretDescription: ctx.CreateEditor(""),
    secretValue: ctx.CreateEditor(""),
    secretProject: ctx.CreateEditor(""),
    replaceValue: ctx.CreateEditor(""),
    recipeId: ctx.CreateEditor(""),
    recipeOwner: ctx.CreateEditor(""),
    recipeRepository: ctx.CreateEditor(""),
    recipeWorkflow: ctx.CreateEditor(""),
    recipeRef: ctx.CreateEditor(""),
    recipeCommand: ctx.CreateEditor(""),
    recipeArgs: ctx.CreateEditor(""),
    recipeCwd: ctx.CreateEditor(""),
    changeOld: ctx.CreateEditor(""),
    changeNext: ctx.CreateEditor(""),
    changeConfirm: ctx.CreateEditor(""),
    dialogPassphrase: ctx.CreateEditor(""),
  }
  const services = {
    Server: service(ctx, "Server"),
    Toast: service(ctx, "Toast"),
    Dialog: service(ctx, "Dialog"),
    System: service(ctx, "System"),
    Secrets: service(ctx, "Secrets"),
    Store: service(ctx, "Store"),
    Sessions: service(ctx, "Sessions"),
    Layout: service(ctx, "Layout"),
    Tabs: service(ctx, "Tabs"),
    Menu: service(ctx, "Menu"),
  }
  const state = createState(services, editors, {
    changed: function () { redraw.Fire() },
    defer: function (run) { return task.defer(run) },
    delay: function (seconds, run) { return task.delay(seconds, run) },
    cancel: function (handle) { task.cancel(handle) },
  })
  const panel = createPanel(state)

  function currentSessionId() {
    try {
      const routed = services.Sessions && typeof services.Sessions.Routed === "function" ? services.Sessions.Routed() : undefined
      return routed && routed.id ? routed.id : undefined
    } catch (error) { return undefined }
  }
  function panelOpen(sessionId) {
    if (!sessionId || !services.Layout || typeof services.Layout.PanelState !== "function") return false
    try { return services.Layout.PanelState(PANEL, sessionId) !== "closed" } catch (error) { return false }
  }
  function open(sessionId) {
    const id = sessionId || currentSessionId()
    if (id) {
      try {
        if (services.Layout && typeof services.Layout.OpenPanel === "function") services.Layout.OpenPanel(PANEL, { sessionId: id })
        return
      } catch (error) { /* fall through to the dialog */ }
    }
    try {
      if (services.Dialog && typeof services.Dialog.Open === "function") services.Dialog.Open("no-session")
    } catch (error) { /* no surface available */ }
  }

  const panelKey = function (tag) {
    return [String(state.version()), state.editorsKey()].join("|")
  }

  ctx.AddPanel({
    id: PANEL,
    title: "Secrets",
    description: "Local passphrase vault for credentials and build recipes",
    icon: "lock",
    width: 560,
    mobile: { title: "Secrets", order: 48, kind: "menu", icon: "lock" },
    render: function (v, props) { return panel.render(v, props) },
  })

  // The fallback when no session is open (legacy gui.tsx Dialog fallback).
  ctx.AddDialog({
    id: "no-session",
    title: "Secrets",
    size: "large",
    render: function (v) {
      return panel.render(v, { sessionId: "", directory: "", active: true, placement: "side", width: 560, height: 0 })
    },
  })
  ctx.AddDialog({
    id: "confirm-reveal",
    title: "Confirm to reveal",
    size: "normal",
    render: function (v) { return v.Memo("confirm-reveal-dialog", panelKey(), function () { return confirmSecretDialog(state, false) }) },
    onDismiss: function () { state.dismissSecretConfirm() },
  })
  ctx.AddDialog({
    id: "confirm-copy",
    title: "Confirm to copy",
    size: "normal",
    render: function (v) { return v.Memo("confirm-copy-dialog", panelKey(), function () { return confirmSecretDialog(state, true) }) },
    onDismiss: function () { state.dismissSecretConfirm() },
  })
  ctx.AddDialog({
    id: "change-passphrase",
    title: "Change passphrase",
    size: "normal",
    render: function (v) { return v.Memo("change-passphrase-dialog", panelKey(), function () { return changePassphraseDialog(state) }) },
    onDismiss: function () { state.closeChangePassphrase() },
  })

  ctx.AddMenuItem({
    menu: "session.panel",
    id: "open",
    title: "Secrets",
    order: 35,
    icon: "lock",
    keybind: ctx.id + ".open",
    opened: function (sessionId) { return panelOpen(sessionId || currentSessionId()) },
    run: function () { open() },
  })

  ctx.AddCommand({
    id: "open",
    title: "Open secrets",
    description: "Local passphrase vault for credentials and build recipes",
    keywords: "secrets vault password credentials recipes",
    group: "Secrets",
    section: "session",
    bind: core.OPEN_KEYBIND,
    featured: true,
    run: function () { open() },
  })
  ctx.AddCommand({
    id: "lock",
    title: "Lock vault",
    keywords: "secrets vault lock",
    group: "Secrets",
    section: "session",
    run: function () { void state.lock() },
  })
  ctx.AddCommand({
    id: "unlock",
    title: "Unlock vault",
    keywords: "secrets vault unlock",
    group: "Secrets",
    section: "session",
    run: function () { open() },
  })
  ctx.AddCommand({
    id: "add",
    title: "Add secret",
    description: "Add a secret to this machine's vault",
    keywords: "secrets vault add password",
    group: "Secrets",
    section: "session",
    slash: { name: "secret", arguments: true },
    run: function (input) {
      const raw = typeof input === "string" ? input.trim() : ""
      const variable = core.credentialRequest(raw)
      if (raw && !variable) {
        state.toast({ title: "Enter a valid secret variable name", variant: "error" })
        return
      }
      state.startNewSecret(variable || "")
      open()
    },
  })

  // Topbar action: icon and optional numeric count only; the full name is in the hover text and accessible label.
  ctx.AddSlot({
    id: "header",
    at: "session.header",
    order: 24,
    render: function (v, props) {
      return v.Memo("secrets-header", [String(state.version()), state.s.status ? "1" : "0", state.s.status && state.s.status.locked ? "0" : "1"].join("|"), function () {
        const vault = state.s.status
        const name = vault ? (vault.locked ? "Secrets · Locked" : "Secrets · " + vault.count) : "Secrets"
        return ui.button({
          key: "secrets-header",
          text: vault && !vault.locked && vault.count > 0 ? String(vault.count) : "",
          label: name,
          help: name,
          icon: "lock",
          variant: "ghost-muted",
          size: "small",
          onPress: function () { open(props && props.sessionId) },
        })
      })
    },
  })

  require("./lib/sidebar-rows").sidebarRows(ctx, "opencode-secrets", () => {
    try {
      if (services.Layout && typeof services.Layout.TogglePanel === "function") {
        services.Layout.TogglePanel(PANEL)
        return
      }
    } catch (error) { /* fall back to opening the panel or the dialog */ }
    open()
  })

  // Server RPC events: unlock/secret requests and pending recipe approvals.
  if (services.Server && typeof services.Server.OnEvent === "function") {
    const atCurrent = function (sessionID) {
      if (!sessionID) return true
      const routed = currentSessionId()
      return !routed || routed === sessionID
    }
    const subscribe = function (name, handler) {
      try {
        const events = services.Server.OnEvent("rpc." + RPC_ID + "." + name, LOCAL)
        if (events && typeof events.Connect === "function") events.Connect(handler)
      } catch (error) { /* no event stream: polling still refreshes */ }
    }
    subscribe("unlock-requested", function (event) {
      const data = event && event.data ? event.data : event || {}
      if (!atCurrent(data.sessionID)) return
      state.toast({ title: "Secrets vault is locked", actions: [{ label: "Unlock", run: function () { if (atCurrent(data.sessionID)) open() } }] })
    })
    subscribe("secret-requested", function (event) {
      const data = event && event.data ? event.data : event || {}
      const variable = core.credentialRequest(String(data.variable || ""))
      if (!variable || !atCurrent(data.sessionID)) return
      state.toast({ title: "Secret requested: " + variable, actions: [{ label: "Add secret", run: function () {
        if (!atCurrent(data.sessionID)) return
        state.startNewSecret(variable)
        open()
      } }] })
    })
    subscribe("approval-requested", function () {
      if (state.token()) {
        state.toast({ title: "A recipe is asking to use a secret", actions: [{ label: "Review", run: function () {
          state.setTab("requests")
          open()
        } }] })
      }
      if (state.authenticated()) void state.loadList()
    })
  }

  if (ctx.Disposing && typeof ctx.Disposing.Connect === "function") {
    ctx.Disposing.Connect(function () { state.dispose() })
  }
  state.start()
})
