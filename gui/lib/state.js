// Secrets' window-half state on OpenCode 2.6 (card 12.5): the vault RPC session, the remembered unlock in the host
// OS keychain (Secrets service), pending approvals, recipes, activity, the secret editor flows and the change-passphrase
// dialog. Values never leave the RPC/editor path: no log, store or event carries a secret or passphrase. Browser
// password fills are withdrawn on 2.6 (plan Q3 default), so there is no fill queue here.
"use strict"

const core = require("./core")
const { createRpc } = require("./rpc")

const RPC_ID = "opencode-secrets.vault"
const UNLOCK_KEY = "remembered-unlock"
const TOKEN = /^[A-Za-z0-9_-]{43}$/

function createState(services, editors, helpers) {
  const call = createRpc(services.Server, RPC_ID)
  const changed = helpers.changed || function () {}
  const defer = helpers.defer || function (run) { return Promise.resolve().then(run) }
  const delay = helpers.delay
  const cancel = helpers.cancel || function () {}

  const storeUi = services.Store && typeof services.Store.Value === "function" ? services.Store.Value("ui", { tab: "secrets" }) : undefined
  function storedTab() {
    if (!storeUi) return "secrets"
    try {
      const doc = storeUi.Get()
      const tab = doc && doc.tab
      return tab === "secrets" || tab === "activity" || tab === "settings" ? tab : "secrets"
    } catch (error) { return "secrets" }
  }
  function writeTab(tab) {
    // Requests come and go: a restart opens the last lasting tab instead.
    if (!storeUi || tab === "requests") return
    try { storeUi.Set({ tab: tab }) } catch (error) { /* the tab still changes in memory */ }
  }

  let revision = 0
  let disposed = false
  let token // Deliberately not reactive or persisted; no Store, log, chat, event or dialog carries the token.
  let autoTried = false
  let listRequest = 0
  let auxiliaryRequest = 0
  let statusRequest = 0
  let pollHandle
  let statusHandle
  let pendingForm = false
  let selectedVersion

  const s = {
    sessionId: undefined,
    directory: undefined,
    active: true,
    tab: storedTab(),
    status: undefined,
    error: undefined,
    items: undefined,
    listError: false,
    approvals: [],
    approvalBusy: false,
    approvalDeciding: undefined,
    approvalExpired: [],
    activity: undefined,
    activityPending: false,
    auxError: false,
    recipeBindings: undefined,
    recipeListError: "",
    // views inside the Secrets tab
    newForm: undefined, // { variable }
    selected: undefined,
    detailMode: "detail", // detail | edit | replace
    showRecipes: false,
    recipeEdit: undefined, // { binding? }
    recipeKind: "github-actions-dispatch", // github-actions-dispatch | command
    recipeNewline: false,
    recipeCredential: "",
    recipeBusy: false,
    recipeError: false,
    secretPolicy: "ask",
    secretProjects: [],
    secretShowValue: false,
    secretBusy: false,
    secretFailed: false,
    replaceShow: false,
    replaceBusy: false,
    revealValue: undefined,
    copied: false,
    detailBusy: false,
    detailError: "",
    // lock / create form
    lockBusy: false,
    lockFailed: false,
    lockAck: false,
    lockRemember: true,
    // settings
    settingsDraft: undefined,
    settingsBusy: false,
    settingsError: "",
    // change-passphrase dialog
    changeOpen: false,
    changeBusy: false,
    changeFailed: false,
    // reveal/copy confirmation dialog
    confirmSecret: undefined, // { kind: "reveal" | "copy", id, version }
    dialogBusy: false,
  }

  function bump() {
    revision++
    if (!disposed) changed()
  }
  function version() { return revision }
  function editorsKey() {
    const keys = Object.keys(editors)
    let out = []
    for (let i = 0; i < keys.length; i++) {
      const ed = editors[keys[i]]
      out.push(ed && typeof ed.Version === "function" ? String(ed.Version()) : "0")
    }
    return out.join(".")
  }
  function opts(directory) {
    const dir = directory !== undefined ? directory : s.directory
    return dir ? { directory: dir } : {}
  }
  function authenticated() { return !!token && !!s.status && s.status.locked === false }
  function toast(spec) {
    try { if (services.Toast && typeof services.Toast.Show === "function") services.Toast.Show(spec) } catch (error) { /* fixed behaviour */ }
  }
  function routedId() {
    try {
      const routed = services.Sessions && typeof services.Sessions.Routed === "function" ? services.Sessions.Routed() : undefined
      return routed && routed.id ? routed.id : undefined
    } catch (error) { return undefined }
  }
  function routedDirectory() {
    try {
      const routed = services.Sessions && typeof services.Sessions.Routed === "function" ? services.Sessions.Routed() : undefined
      return routed && typeof routed.directory === "string" && routed.directory ? routed.directory : undefined
    } catch (error) { return undefined }
  }
  function locationDirectory() { return s.directory !== undefined ? s.directory : routedDirectory() }

  // ---- timers for the 30 s reveal and the 2 s "Copied!" label (core.makeExpiry guards stale callbacks) ------------
  const scheduleTimer = (callback, ms) => delay(ms / 1000, callback)
  const cancelTimer = (handle) => cancel(handle)
  const revealTimer = core.makeExpiry(scheduleTimer, cancelTimer, () => {
    s.revealValue = undefined
    if (!disposed) bump()
  }, core.REVEAL_MS)
  const copyTimer = core.makeExpiry(scheduleTimer, cancelTimer, () => {
    s.copied = false
    if (!disposed) bump()
  }, core.COPIED_MS)
  function hideReveal() { revealTimer.clear(); s.revealValue = undefined }
  function clearCopy() { copyTimer.clear(); s.copied = false }
  function clearDetailFields() {
    hideReveal()
    clearCopy()
    editors.replaceValue.SetText("")
    s.replaceShow = false
    s.replaceBusy = false
    s.detailError = ""
  }

  // ---- remembered unlock (card 30): the host Secrets service keeps the passphrase in the OS keychain --------------
  function secretsAvailable() {
    try {
      const svc = services.Secrets
      return !!svc && typeof svc.Available === "function" && svc.Available() === true &&
        typeof svc.GetAsync === "function" && typeof svc.SetAsync === "function"
    } catch (error) { return false }
  }
  async function loadRemembered() {
    if (!secretsAvailable()) return ""
    try {
      const value = await services.Secrets.GetAsync(UNLOCK_KEY)
      return typeof value === "string" ? value : ""
    } catch (error) { return "" }
  }
  async function keepUnlock(passphrase, keep) {
    if (!secretsAvailable()) return
    try {
      if (keep) await services.Secrets.SetAsync(UNLOCK_KEY, String(passphrase || ""))
      else if (typeof services.Secrets.DeleteAsync === "function") await services.Secrets.DeleteAsync(UNLOCK_KEY)
    } catch (error) { /* fixed behaviour: the vault still works without a saved unlock */ }
  }

  function resetViewState(keepForm) {
    s.selected = undefined
    selectedVersion = undefined
    s.detailMode = "detail"
    if (!keepForm) s.newForm = undefined
    s.showRecipes = false
    s.recipeEdit = undefined
    s.activity = undefined
    s.activityPending = false
    s.recipeBindings = undefined
    s.auxError = false
    s.recipeListError = ""
    s.recipeCredential = ""
    s.recipeError = false
    s.secretShowValue = false
    s.secretBusy = false
    s.secretFailed = false
    s.replaceShow = false
    s.replaceBusy = false
    s.secretPolicy = "ask"
    s.secretProjects = []
    s.detailError = ""
    s.confirmSecret = undefined
    s.dialogBusy = false
    clearDetailFields()
    if (editors.search) editors.search.SetText("")
    if (editors.secretProject) editors.secretProject.SetText("")
    if (editors.secretValue) editors.secretValue.SetText("")
    if (editors.dialogPassphrase) editors.dialogPassphrase.SetText("")
    if (editors.changeOld) {
      editors.changeOld.SetText("")
      editors.changeNext.SetText("")
      editors.changeConfirm.SetText("")
    }
    s.changeOpen = false
    s.changeBusy = false
    s.changeFailed = false
  }

  function invalidate() {
    token = undefined
    hideReveal()
    clearCopy()
    s.selected = undefined
    selectedVersion = undefined
    s.detailMode = "detail"
    s.newForm = undefined
    s.showRecipes = false
    s.recipeEdit = undefined
    s.detailError = ""
    s.items = undefined
    s.approvals = []
    s.approvalExpired = []
    s.listError = false
    s.activity = undefined
    s.recipeBindings = undefined
    s.activityPending = false
    s.auxError = false
    s.secretBusy = false
    bump()
  }

  function sameStatus(a, b) {
    return !!a && !!b && a.initialized === b.initialized && a.locked === b.locked && a.count === b.count &&
      a.idleMinutes === b.idleMinutes && a.retrySeconds === b.retrySeconds
  }
  function statusWait(ms) {
    return new Promise(function (resolve) {
      if (typeof delay === "function") delay(ms / 1000, function () { resolve() })
      else resolve()
    })
  }

  async function refresh(startup) {
    if (disposed) return
    const id = ++statusRequest
    const dir = locationDirectory()
    const next = await core.fetchStatus(
      () => call("status", {}, opts(dir)),
      { startup: !!startup, isCurrent: () => !disposed && id === statusRequest && locationDirectory() === dir, wait: statusWait },
    ).catch(() => ({ error: core.SERVICE_UNAVAILABLE }))
    if (disposed || id !== statusRequest || locationDirectory() !== dir) return
    const before = s.status
    const beforeError = s.error
    const wasAuthenticated = !!token && !!before && before.locked === false
    s.status = next.status
    s.error = next.error
    if (token && (!next.status || next.status.locked)) invalidate()
    const step = core.autoUnlockStep(autoTried, !!token, next.status)
    autoTried = step.tried
    if (step.unlock) void autoUnlock(dir)
    // A token just set (manual unlock, create or launch auto-unlock) becomes usable once the status reports the vault
    // unlocked; the legacy authenticated effect then loaded the catalog and pending approvals.
    if (!wasAuthenticated && authenticated()) void loadList()
    if (!sameStatus(before, s.status) || beforeError !== s.error) bump()
  }

  async function autoUnlock(directory) {
    let passphrase = ""
    try { passphrase = await loadRemembered() } catch (error) { passphrase = "" }
    if (!passphrase || token || disposed) { passphrase = ""; return }
    try {
      const reply = await call("unlock", { passphrase: passphrase }, opts(directory))
      if (!disposed && !token && reply && typeof reply.token === "string" && TOKEN.test(reply.token)) {
        token = reply.token
        bump()
      }
    } catch (error) {
      if (!disposed) toast({ title: "Saved unlock didn't work", description: "Unlock the vault once to update it.", variant: "error" })
    } finally {
      passphrase = ""
      if (!disposed) void refresh()
    }
  }

  function lockReady(create, retrySeconds) {
    const value = editors.lockPassphrase.Text()
    const confirm = editors.lockConfirm.Text()
    const creation = core.passphraseState(value, confirm, s.lockAck, s.lockBusy)
    return retrySeconds <= 0 && !s.lockBusy && (create ? creation.ready : value.length > 0 && value.length <= 1024)
  }

  async function submitLock(create, retrySeconds) {
    if (!lockReady(create, retrySeconds)) return
    s.lockBusy = true
    s.lockFailed = false
    bump()
    const input = {
      passphrase: editors.lockPassphrase.Text(),
      confirmation: editors.lockConfirm.Text(),
      acknowledged: s.lockAck,
      remember: s.lockRemember,
    }
    editors.lockPassphrase.SetText("")
    editors.lockConfirm.SetText("")
    let success = false
    let sent = false
    try {
      sent = true
      const reply = create ? await call("create", { passphrase: input.passphrase, confirmation: input.confirmation, acknowledged: !!input.acknowledged }, opts())
        : await call("unlock", { passphrase: input.passphrase }, opts())
      if (!disposed && reply && typeof reply.token === "string" && TOKEN.test(reply.token)) {
        token = reply.token
        bump()
        void keepUnlock(input.passphrase, input.remember !== false)
        success = true
      }
    } catch (error) { success = false }
    finally {
      input.passphrase = ""
      input.confirmation = ""
      if (!disposed) {
        s.lockBusy = false
        s.lockFailed = !success
        bump()
        if (sent) void refresh()
      }
    }
  }

  async function lock() {
    const capability = token
    if (!capability) return
    invalidate()
    try {
      await call("lock", { token: capability }, opts())
      toast({ title: "Vault locked", variant: "success" })
    } catch (error) { toast({ title: "Unable to lock vault", variant: "error" }) }
    finally { if (!disposed) void refresh() }
  }

  // ---- catalog and pending approvals (the legacy 2.5 s polling) ---------------------------------------------------
  async function loadList() {
    const id = ++listRequest
    const capability = token
    if (!authenticated() || !capability) { s.items = undefined; s.approvals = []; bump(); return }
    const dir = s.directory
    try {
      const replies = await Promise.all([
        call("list", { token: capability }, opts(dir)),
        call("pendingApprovals", { token: capability }, opts(dir)),
      ])
      if (disposed || id !== listRequest || capability !== token) return
      const catalog = replies[0] && Array.isArray(replies[0].items) ? replies[0].items : []
      const queue = replies[1] && Array.isArray(replies[1].approvals) ? replies[1].approvals : []
      s.items = catalog
      // A request that runs out leaves the server's list. Say so, or it would seem to vanish.
      const now = Date.now()
      const gone = s.approvals.filter(function (entry) {
        return entry.expiresAt <= now && !queue.some(function (next) { return next.id === entry.id })
      }).map(function (entry) { return { id: entry.id, variable: String((entry.request || {}).variable || "") } })
      if (gone.length) s.approvalExpired = s.approvalExpired.concat(gone).slice(-3)
      s.approvals = queue
      s.listError = false
      if (s.selected) {
        const found = catalog.filter(function (item) { return item.id === s.selected })[0]
        if (!found) {
          s.selected = undefined
          selectedVersion = undefined
          s.detailMode = "detail"
          clearDetailFields()
        } else if (selectedVersion !== undefined && found.valueVersion !== selectedVersion) {
          selectedVersion = found.valueVersion
          clearDetailFields()
        }
      }
    } catch (error) {
      if (disposed || id !== listRequest || capability !== token) return
      s.items = undefined
      s.approvals = []
      s.approvalExpired = []
      s.listError = true
    }
    bump()
  }

  async function loadAuxiliary() {
    const id = ++auxiliaryRequest
    const capability = token
    const wantRecipes = s.tab === "secrets" && s.showRecipes
    const wantActivity = s.tab === "activity"
    if (!authenticated() || !capability || (!wantRecipes && !wantActivity)) return
    const dir = s.directory
    if (wantActivity) { s.activityPending = true; s.auxError = false; bump() }
    try {
      if (wantRecipes) {
        const rows = await call("recipes", { token: capability }, opts(dir))
        if (disposed || id !== auxiliaryRequest || capability !== token || !authenticated()) return
        s.recipeBindings = rows && Array.isArray(rows.recipes) ? rows.recipes : []
      } else {
        const rows = await call("activity", {}, opts(dir))
        if (disposed || id !== auxiliaryRequest || capability !== token || !authenticated()) return
        const entries = rows && Array.isArray(rows.entries) ? rows.entries : []
        s.activity = entries.slice().reverse()
      }
      s.auxError = false
    } catch (error) {
      if (!disposed && id === auxiliaryRequest && capability === token) s.auxError = true
    } finally {
      if (wantActivity && !disposed && id === auxiliaryRequest) s.activityPending = false
      if (!disposed && id === auxiliaryRequest) bump()
    }
  }

  function setTab(tab) {
    if (tab !== "requests" && tab !== "secrets" && tab !== "activity" && tab !== "settings") return
    if (tab !== "secrets") {
      s.newForm = undefined
      s.selected = undefined
      selectedVersion = undefined
      s.detailMode = "detail"
      s.showRecipes = false
      s.recipeEdit = undefined
      clearDetailFields()
    }
    if (s.tab !== tab) s.approvalExpired = []
    s.tab = tab
    writeTab(tab)
    s.activity = undefined
    s.activityPending = false
    s.auxError = false
    if (tab === "activity" || (tab === "secrets" && s.showRecipes)) void loadAuxiliary()
    bump()
  }

  function setPanelProps(sessionId, directory, active) {
    const nextDirectory = directory || undefined
    const sessionChanged = s.sessionId !== sessionId
    const directoryChanged = s.directory !== nextDirectory
    if (sessionChanged) {
      // A command's `/secret NAME` prefill is set just before the panel opens for that chat; every other chat
      // switch clears the open detail/form/search, as the legacy visit effect did.
      const keepForm = pendingForm
      pendingForm = false
      resetViewState(keepForm)
      s.items = undefined
      s.approvals = []
      s.approvalExpired = []
      s.listError = false
    } else {
      pendingForm = false
      if (directoryChanged) {
        s.items = undefined
        s.approvals = []
        s.approvalExpired = []
        s.listError = false
      }
    }
    if (sessionChanged || directoryChanged) {
      s.sessionId = sessionId
      s.directory = nextDirectory
      revision++
      if (authenticated()) {
        const dir = s.directory
        defer(function () { if (!disposed && s.directory === dir && authenticated()) void loadList() })
      }
    } else {
      s.directory = nextDirectory
    }
    if (active !== s.active || active === false) {
      s.active = active
      if (!active) { hideReveal(); clearCopy() }
    }
  }

  function selectItem(id) {
    s.selected = id
    const found = (s.items || []).filter(function (item) { return item.id === id })[0]
    selectedVersion = found ? found.valueVersion : undefined
    s.detailMode = "detail"
    clearDetailFields()
    s.secretFailed = false
    s.secretShowValue = false
    bump()
  }
  function backFromDetail() {
    s.selected = undefined
    selectedVersion = undefined
    s.detailMode = "detail"
    clearDetailFields()
    bump()
  }

  // ---- create / edit / replace / delete / reveal ------------------------------------------------------------------
  function resetSecretForm(item) {
    editors.secretName.SetText(item ? item.name : "")
    editors.secretVariable.SetText(item ? item.variable : "")
    editors.secretDescription.SetText(item ? (item.description || "") : "")
    editors.secretValue.SetText("")
    editors.secretProject.SetText("")
    s.secretPolicy = item ? item.policy : "ask"
    s.secretProjects = item && Array.isArray(item.projects) ? item.projects.slice() : []
    s.secretShowValue = false
    s.secretBusy = false
    s.secretFailed = false
  }
  function startNewSecret(variable) {
    resetSecretForm(undefined)
    pendingForm = true
    if (variable) editors.secretVariable.SetText(String(variable))
    s.newForm = { variable: String(variable || "") }
    s.selected = undefined
    selectedVersion = undefined
    s.detailMode = "detail"
    s.showRecipes = false
    s.recipeEdit = undefined
    s.tab = "secrets"
    writeTab("secrets")
    clearDetailFields()
    s.detailError = ""
    bump()
  }
  function startEditSecret(item) {
    resetSecretForm(item)
    s.newForm = undefined
    s.selected = item.id
    selectedVersion = item.valueVersion
    s.detailMode = "edit"
    s.showRecipes = false
    s.recipeEdit = undefined
    clearDetailFields()
    bump()
  }
  function cancelSecretForm() {
    editors.secretValue.SetText("")
    editors.secretProject.SetText("")
    s.secretShowValue = false
    s.secretFailed = false
    s.secretBusy = false
    if (s.newForm) s.newForm = undefined
    else if (s.detailMode === "edit") s.detailMode = "detail"
    bump()
  }
  function setSecretShowValue(show) { s.secretShowValue = !!show; bump() }
  function setSecretPolicy(policy) {
    if (policy !== "ask" && policy !== "allow" && policy !== "deny") return
    s.secretPolicy = policy
    bump()
  }
  function addSecretProject(path) {
    const value = String(path || "").trim()
    if (!core.validProject(value) || s.secretProjects.length >= 32 || s.secretProjects.indexOf(value) >= 0) return
    s.secretProjects = s.secretProjects.concat([value])
    editors.secretProject.SetText("")
    bump()
  }
  function removeSecretProject(path) {
    s.secretProjects = s.secretProjects.filter(function (entry) { return entry !== path })
    bump()
  }

  function secretMetadata(editing) {
    return {
      name: editors.secretName.Text().trim(),
      variable: editors.secretVariable.Text(),
      description: editors.secretDescription.Text(),
      policy: s.secretPolicy,
      projects: s.secretProjects.slice(),
      commands: editing && Array.isArray(editing.commands) ? editing.commands : [],
      // Browser password fills are withdrawn on 2.6; existing trusted sites stay untouched.
      sites: editing && Array.isArray(editing.sites) ? editing.sites : [],
    }
  }
  function secretFormReady(editing) {
    if (s.secretBusy) return false
    if (editors.secretProject.Text().trim()) return false
    const metadata = secretMetadata(editing)
    const existing = (s.items || []).filter(function (item) { return !editing || item.id !== editing.id }).map(function (item) { return item.variable })
    if (!core.validMetadata(metadata, existing)) return false
    return !!editing || core.validSecretValue(editors.secretValue.Text())
  }
  async function submitSecretForm(editing) {
    if (!secretFormReady(editing)) return
    s.secretBusy = true
    s.secretFailed = false
    bump()
    const metadata = secretMetadata(editing)
    let value = editors.secretValue.Text()
    editors.secretValue.SetText("")
    editors.secretProject.SetText("")
    s.secretShowValue = false
    let ok = false
    try {
      if (editing) {
        if (!authenticated()) return
        try {
          await call("update", { token: token, id: editing.id, item: metadata }, opts())
          void refresh()
          void loadList()
          ok = true
        } catch (error) { ok = false }
      } else {
        if (!authenticated()) return
        const payload = { token: token, item: metadata, value: value }
        try {
          await call("add", payload, opts())
          payload.value = ""
          void refresh()
          void loadList()
          ok = true
        } catch (error) { ok = false }
        finally { payload.value = "" }
      }
    } finally {
      value = ""
      if (!disposed) {
        s.secretBusy = false
        if (ok && editing) { s.detailMode = "detail"; toast({ title: "Secret details saved", variant: "success" }) }
        else if (ok) { s.newForm = undefined; toast({ title: "Secret added", variant: "success" }) }
        else s.secretFailed = true
        bump()
      }
    }
  }

  function startReplace() {
    clearDetailFields()
    s.replaceBusy = false
    s.detailMode = "replace"
    bump()
  }
  function cancelReplace() {
    editors.replaceValue.SetText("")
    s.replaceShow = false
    s.replaceBusy = false
    s.detailError = ""
    s.detailMode = "detail"
    bump()
  }
  function setReplaceShow(show) { s.replaceShow = !!show; bump() }
  async function submitReplace(item) {
    const value = editors.replaceValue.Text()
    if (s.replaceBusy || !authenticated() || !core.validSecretValue(value)) return
    s.replaceBusy = true
    s.detailError = ""
    bump()
    editors.replaceValue.SetText("")
    s.replaceShow = false
    const payload = { token: token, id: item.id, value: value }
    let ok = false
    try {
      await call("replace", payload, opts())
      void refresh()
      void loadList()
      ok = true
    } catch (error) { ok = false }
    finally {
      payload.value = ""
      if (!disposed) {
        s.replaceBusy = false
        if (ok) { s.detailMode = "detail"; toast({ title: "Secret value replaced", variant: "success" }) }
        else s.detailError = "Unable to replace secret value."
        bump()
      }
    }
  }
  async function removeSecret(item) {
    if (!authenticated()) return false
    try {
      await call("remove", { token: token, id: item.id }, opts())
      void refresh()
      void loadList()
      return true
    } catch (error) { return false }
  }

  function openSecretConfirm(kind) {
    const id = s.selected
    const current = (s.items || []).filter(function (item) { return item.id === id })[0]
    if (!id || !current || !s.active || !authenticated()) return
    s.confirmSecret = { kind: kind, id: id, version: current.valueVersion }
    s.dialogBusy = false
    s.detailError = ""
    editors.dialogPassphrase.SetText("")
    bump()
    if (services.Dialog && typeof services.Dialog.Open === "function") {
      try { services.Dialog.Open(kind === "copy" ? "confirm-copy" : "confirm-reveal") } catch (error) { /* host has no dialog */ }
    }
  }
  function cancelSecretConfirm() {
    s.confirmSecret = undefined
    s.dialogBusy = false
    editors.dialogPassphrase.SetText("")
    if (services.Dialog && typeof services.Dialog.Close === "function") {
      try { services.Dialog.Close() } catch (error) {}
    }
    bump()
  }
  async function submitSecretConfirm() {
    const pending = s.confirmSecret
    if (!pending || s.dialogBusy) return
    let passphrase = editors.dialogPassphrase.Text()
    editors.dialogPassphrase.SetText("")
    if (!passphrase) return
    s.dialogBusy = true
    s.confirmSecret = undefined
    bump()
    if (services.Dialog && typeof services.Dialog.Close === "function") {
      try { services.Dialog.Close() } catch (error) {}
    }
    const payload = { token: token, id: pending.id, version: pending.version, passphrase: passphrase }
    let value
    try {
      const reply = await call("reveal", payload, opts())
      if (reply && typeof reply.value === "string") value = reply.value
    } catch (error) { value = undefined }
    finally {
      passphrase = ""
      payload.passphrase = ""
      payload.token = ""
      s.dialogBusy = false
    }
    if (disposed) { value = undefined; return }
    const current = (s.items || []).filter(function (item) { return item.id === pending.id })[0]
    if (s.selected !== pending.id || !current || current.valueVersion !== pending.version) { value = undefined; bump(); return }
    if (value === undefined) {
      s.detailError = pending.kind === "copy" ? "Unable to copy secret." : "Unable to reveal secret."
    } else if (pending.kind === "copy") {
      try {
        if (!services.System || typeof services.System.CopyText !== "function") throw new Error("no clipboard")
        services.System.CopyText(value)
        s.copied = true
        s.detailError = ""
        copyTimer.start()
      } catch (error) { s.detailError = "Unable to copy secret." }
      value = undefined
    } else {
      hideReveal()
      s.revealValue = value
      s.detailError = ""
      revealTimer.start()
    }
    bump()
  }
  function hideRevealNow() { hideReveal(); bump() }
  function dismissSecretConfirm() {
    s.confirmSecret = undefined
    s.dialogBusy = false
    editors.dialogPassphrase.SetText("")
    bump()
  }

  async function decideApproval(id, approved) {
    if (s.approvalBusy || !token) return
    s.approvalBusy = true
    s.approvalDeciding = { id: id, approved: !!approved }
    bump()
    try {
      await call("decideApproval", { token: token, id: id, approved: !!approved }, opts())
      s.approvals = s.approvals.filter(function (entry) { return entry.id !== id })
      toast({ title: approved ? "Request approved" : "Request denied", variant: "success" })
    } catch (error) { toast({ title: "Approval is no longer available", variant: "error" }) }
    finally {
      if (!disposed) { s.approvalBusy = false; s.approvalDeciding = undefined; void loadList(); bump() }
    }
  }

  // ---- build recipes ----------------------------------------------------------------------------------------------
  function setShowRecipes(show) {
    s.showRecipes = !!show
    s.recipeEdit = undefined
    s.recipeError = false
    s.recipeListError = ""
    if (show) { s.newForm = undefined; s.selected = undefined; selectedVersion = undefined; s.detailMode = "detail"; clearDetailFields() }
    s.recipeBindings = undefined
    s.auxError = false
    bump()
    if (show) { writeTab("secrets"); void loadAuxiliary() }
  }
  function resetRecipeEditors(recipe) {
    const value = recipe || {}
    const command = value.kind === "command"
    editors.recipeId.SetText(value.id || "")
    editors.recipeOwner.SetText(command ? "" : value.owner || "")
    editors.recipeRepository.SetText(command ? "" : value.repository || "")
    editors.recipeWorkflow.SetText(command ? "" : value.workflow || "")
    editors.recipeRef.SetText(command ? "" : value.ref || "")
    editors.recipeCommand.SetText(command ? value.command || "" : "")
    editors.recipeArgs.SetText(command ? JSON.stringify(value.args || []) : "[]")
    editors.recipeCwd.SetText(command ? value.cwd || "" : "")
  }
  function startNewRecipe() {
    s.recipeKind = "github-actions-dispatch"
    s.recipeNewline = false
    resetRecipeEditors(undefined)
    s.recipeCredential = ""
    s.recipeError = false
    s.recipeEdit = {}
    bump()
  }
  function startEditRecipe(binding) {
    s.recipeKind = binding.recipe.kind === "command" ? "command" : "github-actions-dispatch"
    s.recipeNewline = binding.recipe.kind === "command" ? !!binding.recipe.newline : false
    resetRecipeEditors(binding.recipe)
    s.recipeCredential = binding.credentialId || ""
    s.recipeError = false
    s.recipeEdit = { binding: binding }
    bump()
  }
  function cancelRecipeEdit() {
    if (s.recipeEdit && s.recipeEdit.binding) s.recipeEdit = {}
    else s.recipeEdit = undefined
    s.recipeError = false
    bump()
  }
  function backFromRecipes() {
    if (s.recipeEdit) { cancelRecipeEdit(); return }
    setShowRecipes(false)
  }
  function setRecipeCredential(id) {
    s.recipeCredential = typeof id === "string" ? id : ""
    bump()
  }
  function setRecipeKind(kind) {
    if (kind !== "github-actions-dispatch" && kind !== "command") return
    s.recipeKind = kind
    s.recipeError = false
    bump()
  }
  function setRecipeNewline(value) {
    s.recipeNewline = !!value
    bump()
  }
  function recipeDraft() {
    const id = editors.recipeId.Text().trim()
    if (s.recipeKind === "command") {
      let args = []
      const raw = editors.recipeArgs.Text().trim()
      if (raw) {
        try { args = JSON.parse(raw) } catch (error) { args = null }
      }
      return {
        id: id,
        kind: "command",
        command: editors.recipeCommand.Text().trim(),
        args: args,
        cwd: editors.recipeCwd.Text().trim(),
        newline: !!s.recipeNewline,
      }
    }
    return {
      id: id,
      kind: "github-actions-dispatch",
      owner: editors.recipeOwner.Text().trim(),
      repository: editors.recipeRepository.Text().trim(),
      workflow: editors.recipeWorkflow.Text().trim(),
      ref: editors.recipeRef.Text().trim(),
    }
  }
  function validateRecipeDraft(editing) {
    const draft = recipeDraft()
    const credentials = s.items || []
    if (!credentials.some(function (item) { return item.id === s.recipeCredential })) return undefined
    if (!editing.binding && (s.recipeBindings || []).some(function (row) { return row.recipe.id === draft.id })) return undefined
    try { return core.parseRecipe(draft) } catch (error) { return undefined }
  }
  async function saveRecipe(recipe, credentialId) {
    if (!authenticated()) return false
    try {
      await call("setRecipe", { token: token, recipe: recipe, credentialId: credentialId }, opts())
      void loadAuxiliary()
      return true
    } catch (error) { return false }
  }
  async function removeRecipe(id) {
    if (!authenticated()) return false
    try {
      await call("removeRecipe", { token: token, id: id }, opts())
      void loadAuxiliary()
      return true
    } catch (error) { return false }
  }

  // ---- settings, passphrase change and reset -----------------------------------------------------------------------
  function setSettingsDraft(minutes) { s.settingsDraft = minutes; bump() }
  async function saveAutoLock() {
    const minutes = s.settingsDraft
    if (s.settingsBusy || minutes === undefined || !s.status || minutes === s.status.idleMinutes || !authenticated()) return
    s.settingsBusy = true
    s.settingsError = ""
    bump()
    try {
      const reply = await call("setAutoLock", { token: token, minutes: minutes }, opts())
      if (reply && reply.ok === true) {
        s.settingsDraft = undefined
        toast({ title: "Auto-lock updated", variant: "success" })
      } else s.settingsError = "Unable to update auto-lock."
    } catch (error) { s.settingsError = "Unable to update auto-lock." }
    finally {
      if (!disposed) { s.settingsBusy = false; void refresh(); bump() }
    }
  }
  function openChangePassphrase() {
    if (!authenticated() || s.settingsBusy) return
    editors.changeOld.SetText("")
    editors.changeNext.SetText("")
    editors.changeConfirm.SetText("")
    s.changeOpen = true
    s.changeBusy = false
    s.changeFailed = false
    bump()
    if (services.Dialog && typeof services.Dialog.Open === "function") {
      try { services.Dialog.Open("change-passphrase") } catch (error) {}
    }
  }
  function closeChangePassphrase() {
    editors.changeOld.SetText("")
    editors.changeNext.SetText("")
    editors.changeConfirm.SetText("")
    s.changeOpen = false
    s.changeBusy = false
    s.changeFailed = false
    bump()
  }
  function cancelChangePassphrase() {
    closeChangePassphrase()
    if (services.Dialog && typeof services.Dialog.Close === "function") {
      try { services.Dialog.Close() } catch (error) {}
    }
  }
  async function submitChangePassphrase() {
    const input = { old: editors.changeOld.Text(), next: editors.changeNext.Text(), confirmation: editors.changeConfirm.Text() }
    if (s.changeBusy || !core.canChangePassphrase(input) || !authenticated()) return
    s.changeBusy = true
    s.changeFailed = false
    bump()
    const capability = token
    editors.changeOld.SetText("")
    editors.changeNext.SetText("")
    editors.changeConfirm.SetText("")
    const payload = { token: capability, old: input.old, next: input.next, confirmation: input.confirmation }
    let ok = false
    try {
      const reply = await call("change", payload, opts())
      if (reply && typeof reply.token === "string" && TOKEN.test(reply.token)) {
        if (!disposed && token === capability) { token = reply.token; bump() }
        ok = true
        const saved = await loadRemembered()
        if (saved) void keepUnlock(payload.next, true)
      }
    } catch (error) { ok = false }
    finally {
      input.old = input.next = input.confirmation = ""
      payload.old = payload.next = payload.confirmation = payload.token = ""
      if (!disposed) {
        s.changeBusy = false
        if (ok) { toast({ title: "Passphrase changed", variant: "success" }); closeChangePassphrase(); if (services.Dialog && typeof services.Dialog.Close === "function") { try { services.Dialog.Close() } catch (error) {} } }
        else s.changeFailed = true
        bump()
        void refresh()
      }
    }
  }
  async function resetVault(confirmation) {
    const capability = token
    if (!authenticated() || !capability) return false
    try {
      const reply = await call("reset", { token: capability, confirmation: confirmation }, opts())
      if (!reply || reply.ok !== true) return false
      if (!disposed && token === capability) invalidate()
      void keepUnlock("", false)
      return true
    } catch (error) { return false }
  }
  async function resetVaultFlow() {
    if (s.settingsBusy || !authenticated()) return
    s.settingsBusy = true
    s.settingsError = ""
    bump()
    let result = "failed"
    try {
      result = await core.confirmVaultReset(
        () => services.Dialog.ConfirmAsync({ title: "Reset vault?", body: "This permanently deletes all saved secrets, recipes, and vault activity.", confirmLabel: "Continue to reset", destructive: true }).then(function (v) { return v === true }),
        () => services.Dialog.PromptAsync({ title: "Confirm vault reset", body: "Type " + core.RESET_CONFIRMATION + " exactly to delete this vault.", confirmLabel: "Reset vault", placeholder: core.RESET_CONFIRMATION }).then(function (v) { return v == null ? undefined : String(v) }),
        () => !disposed && authenticated(),
        (confirmation) => resetVault(confirmation),
      )
    } catch (error) { result = "failed" }
    if (disposed) return
    s.settingsBusy = false
    if (result === "reset") toast({ title: "Vault reset", variant: "success" })
    else if (result === "mismatch") s.settingsError = "Type " + core.RESET_CONFIRMATION + " exactly. The vault was not reset."
    else if (result !== "cancelled") s.settingsError = "Unable to reset vault."
    bump()
    if (result === "reset") void refresh()
  }
  async function forgetUnlock() {
    await keepUnlock("", false)
    toast({ title: "Saved unlock forgotten. The vault will ask for the passphrase after restarts.", variant: "success" })
    return true
  }
  function openAuditChat(id) {
    if (!/^ses_[A-Za-z0-9]+$/.test(id)) return
    try {
      if (services.Tabs && typeof services.Tabs.Open === "function") services.Tabs.Open({ sessionId: id, server: "local", focus: true })
    } catch (error) { /* no tab service */ }
  }

  // ---- polling and lifecycle ---------------------------------------------------------------------------------------
  function schedule() {
    if (disposed || pollHandle || !delay) return
    pollHandle = delay(2.5, function () {
      pollHandle = undefined
      if (disposed) return
      if (authenticated()) void loadList()
      schedule()
    })
  }
  function scheduleStatus() {
    if (disposed || statusHandle || !delay) return
    statusHandle = delay(1, function () {
      statusHandle = undefined
      if (disposed) return
      void refresh()
      scheduleStatus()
    })
  }
  function start() {
    defer(function () {
      if (disposed) return
      void refresh(true)
      schedule()
      scheduleStatus()
    })
  }
  function dispose() {
    disposed = true
    revealTimer.clear()
    copyTimer.clear()
    if (pollHandle) { try { cancel(pollHandle) } catch (error) {} pollHandle = undefined }
    if (statusHandle) { try { cancel(statusHandle) } catch (error) {} statusHandle = undefined }
    const keys = ["lockPassphrase", "lockConfirm", "secretValue", "replaceValue", "dialogPassphrase", "changeOld", "changeNext", "changeConfirm"]
    for (let i = 0; i < keys.length; i++) {
      const editor = editors[keys[i]]
      if (editor && typeof editor.SetText === "function") editor.SetText("")
    }
  }
  function retryStatus() { s.error = undefined; bump(); return refresh(false) }
  function retryRecipes() { s.recipeListError = ""; s.auxError = false; bump(); void loadList(); void loadAuxiliary() }
  function refreshActivity() { if (s.activityPending) return; void loadAuxiliary() }

  return {
    s: s, editors: editors, services: services, token: function () { return token },
    version: version, editorsKey: editorsKey, bump: bump, changed: changed, toast: toast, routedId: routedId,
    authenticated: authenticated, invalidate: invalidate, retryStatus: retryStatus,
    refresh: refresh, lock: lock, lockReady: lockReady, submitLock: submitLock,
    loadList: loadList, loadAuxiliary: loadAuxiliary, retryRecipes: retryRecipes, refreshActivity: refreshActivity,
    setTab: setTab, setPanelProps: setPanelProps, selectItem: selectItem, backFromDetail: backFromDetail,
    startNewSecret: startNewSecret, startEditSecret: startEditSecret, cancelSecretForm: cancelSecretForm,
    setSecretShowValue: setSecretShowValue, setSecretPolicy: setSecretPolicy,
    addSecretProject: addSecretProject, removeSecretProject: removeSecretProject,
    secretMetadata: secretMetadata, secretFormReady: secretFormReady, submitSecretForm: submitSecretForm,
    startReplace: startReplace, cancelReplace: cancelReplace, setReplaceShow: setReplaceShow, submitReplace: submitReplace,
    removeSecret: removeSecret, openSecretConfirm: openSecretConfirm, cancelSecretConfirm: cancelSecretConfirm,
    submitSecretConfirm: submitSecretConfirm, hideRevealNow: hideRevealNow, dismissSecretConfirm: dismissSecretConfirm,
    decideApproval: decideApproval,
    setShowRecipes: setShowRecipes, startNewRecipe: startNewRecipe, startEditRecipe: startEditRecipe,
    cancelRecipeEdit: cancelRecipeEdit, backFromRecipes: backFromRecipes, setRecipeCredential: setRecipeCredential,
    setRecipeKind: setRecipeKind, setRecipeNewline: setRecipeNewline,
    recipeDraft: recipeDraft, validateRecipeDraft: validateRecipeDraft, saveRecipe: saveRecipe, removeRecipe: removeRecipe,
    setSettingsDraft: setSettingsDraft, saveAutoLock: saveAutoLock,
    openChangePassphrase: openChangePassphrase, cancelChangePassphrase: cancelChangePassphrase, closeChangePassphrase: closeChangePassphrase,
    submitChangePassphrase: submitChangePassphrase, resetVaultFlow: resetVaultFlow, forgetUnlock: forgetUnlock,
    openAuditChat: openAuditChat, start: start, dispose: dispose,
  }
}

module.exports = { createState, RPC_ID, UNLOCK_KEY }
