import { Command, MenuItem, Panel, Plugin, Slot, Store, Style, type DialogHandle, type MountedSession, type PanelTab } from "@opencode/plugin/gui"
import { Schema } from "effect"
import { createEffect, createMemo, createSignal, createUniqueId, For, onCleanup, Show, untrack } from "solid-js"
import css from "./gui.css?raw"
import { SecretsRpc } from "./rpc"
import { addSidebarEntry } from "./sidebar-entry"
import { credentialRequest, fetchStatus, OPEN_KEYBIND, SERVICE_UNAVAILABLE, type VaultStatus } from "./view-state"
import { LockView } from "./views/lock"
import { VaultSettings } from "./views/settings"
import { NewSecretView } from "./views/secrets"
import { ActivityView } from "./views/activity"
import { SecretDetail } from "./views/detail"
import { RecipeView } from "./views/recipes"
import type { PaneHeading } from "./views/pane-heading"
import { filterSecrets } from "./secret-view-state"
import type { AuditEvent, Credential, CredentialInput, RecipeBinding } from "./vault"
import type { BuildRecipe } from "./recipes"
import type { Approval } from "./tools"

type FormRequest = { visit: object; variable: string }
type PendingApproval = { id: string; request: Approval; expiresAt: number }
const tabs = [{ key: "secrets", label: "Secrets" }, { key: "activity", label: "Activity" }, { key: "settings", label: "Settings" }] as const
type VaultTab = typeof tabs[number]["key"]

const definition = Plugin.define({
  stores: { ui: Store.global(Schema.Struct({ tab: Schema.Literals(["secrets", "activity", "settings"]) }), { tab: "secrets" }) },
})

const setup: Plugin.Setup<typeof definition> = (ctx) => {
    const panelKey = `${ctx.id}:main`
    const panelTab: PanelTab = { id: "main", title: "Secrets", closable: "compact", fallback: true }
    const ui = ctx.ui
    const [pendingForm, setPendingForm] = createSignal<FormRequest>()
    const [status, setStatus] = createSignal<VaultStatus>()
    const [error, setError] = createSignal<string>()
    const [generation, bump] = createSignal(0)
    // Deliberately not reactive or persisted; no Store, log, chat, or event carries the token.
    let token: string | undefined
    let alive = true
    let statusRequest: AbortController | undefined
    let lastClient = ctx.client
    let fallback: DialogHandle | undefined
    const rpc = () => ctx.client.rpc(SecretsRpc)
    const options = (directory?: string) => ({ location: directory ? { directory } : undefined })
    const currentDirectory = () => ctx.sessions.current()?.directory
    const statusDirectory = createMemo(currentDirectory)
    const invalidate = () => { token = undefined; bump((n) => n + 1) }

    async function refresh(startup = false) {
      if (!alive) return
      statusRequest?.abort()
      const request = new AbortController()
      statusRequest = request
      const { signal } = request
      const directory = currentDirectory()
      const client = ctx.client
      const isCurrent = () => alive && !signal.aborted && currentDirectory() === directory && ctx.client === client
      try {
        const next = await fetchStatus(() => client.rpc(SecretsRpc).status({}, { ...options(directory), signal }),
          { startup, signal, isCurrent })
        if (!isCurrent()) return
        setStatus(next.status)
        setError(next.error)
        if (token && (!next.status || next.status.locked)) invalidate()
      } finally { if (statusRequest === request) statusRequest = undefined }
    }

    async function authorize(input: { passphrase: string; confirmation: string; acknowledged: boolean },
      form: { mode: "create" | "unlock"; directory?: string; client: typeof ctx.client }, isCurrent: () => boolean) {
      let sent = false
      try {
        if (!isCurrent()) return false
        const target = form.client.rpc(SecretsRpc)
        sent = true
        const reply = (form.mode === "create" ? await target.create(input, options(form.directory))
          : await target.unlock({ passphrase: input.passphrase }, options(form.directory))) as { token?: unknown }
        if (!isCurrent() ||
            !reply || typeof reply.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(reply.token)) return false
        token = reply.token
        bump((n) => n + 1)
        return true
      } catch { return false }
      finally {
        input.passphrase = ""
        input.confirmation = ""
        if (sent && isCurrent()) await refresh()
      }
    }

    async function lock() {
      const capability = token
      if (!capability) return
      invalidate()
      try {
        await rpc().lock({ token: capability }, options(currentDirectory()))
        ctx.toast.show({ title: "Vault locked", variant: "success" })
      } catch { ctx.toast.show({ title: "Unable to lock vault", variant: "error" }) }
      finally { await refresh() }
    }

    function open(session = ctx.sessions.current(), variable?: string) {
      if (session) {
        if (variable !== undefined) setPendingForm({ visit: session.visit, variable })
        ctx.layout.open(panelKey, session, { background: true })
      } else {
        fallback?.close()
        fallback = ctx.dialogs.open(() => (
          <ui.Dialog title="Secrets" size="normal">
            <VaultPane session={() => undefined} initialVariable={variable} dialog />
          </ui.Dialog>
        ))
      }
      if (!statusRequest) void refresh()
    }

    function VaultPane(props: { session: () => MountedSession | undefined; initialVariable?: string; dialog?: boolean }) {
      const initialForm = () => props.initialVariable === undefined ? undefined : { variable: props.initialVariable }
      const [newForm, setNewForm] = createSignal(initialForm())
      const [items, setItems] = createSignal<Credential[]>()
      const [approvals, setApprovals] = createSignal<PendingApproval[]>([])
      // JSON polling creates new objects. Keep each row (and its focused button)
      // keyed by the server request ID, not by the response object's identity.
      const approvalsByID = createMemo(() => new Map(approvals().map((entry) => [entry.id, entry])))
      const approvalIDs = createMemo(() => [...approvalsByID().keys()])
      const [search, setSearch] = createSignal("")
      const [listError, setListError] = createSignal(false)
      const [busy, setBusy] = createSignal(false)
      const [selected, setSelected] = createSignal<string>()
      const [showRecipes, setShowRecipes] = createSignal(false)
      const [recipeBindings, setRecipeBindings] = createSignal<RecipeBinding[]>()
      const [activity, setActivity] = createSignal<AuditEvent[]>()
      const [activityPending, setActivityPending] = createSignal(false)
      const [auxError, setAuxError] = createSignal(false)
      const [paneHeading, setPaneHeading] = createSignal<PaneHeading>()
      function mountHeading(heading: PaneHeading) {
        setPaneHeading(heading)
        return () => setPaneHeading((current) => current === heading ? undefined : current)
      }
      const [documentVisible, setDocumentVisible] = createSignal(document.visibilityState === "visible")
      const updateVisibility = () => setDocumentVisible(document.visibilityState === "visible")
      document.addEventListener("visibilitychange", updateVisibility)
      onCleanup(() => document.removeEventListener("visibilitychange", updateVisibility))
      const tabID = createUniqueId()
      const tabButtons: Partial<Record<VaultTab, HTMLButtonElement>> = {}
      const tab = (): VaultTab => newForm() ? "secrets" : ctx.stores.ui.value.tab
      function selectTab(key: VaultTab) {
        if (key !== "secrets") { setNewForm(undefined); setSelected(undefined); setShowRecipes(false) }
        ctx.stores.ui.update((draft) => { draft.tab = key })
      }
      let mounted = true
      let request = 0
      onCleanup(() => { mounted = false; ++request })

      createEffect(() => {
        const visit = props.session()?.visit
        setNewForm(visit === undefined ? initialForm() : undefined)
        setSelected(undefined)
        setShowRecipes(false)
        setSearch("")
      })
      createEffect(() => {
        const next = pendingForm()
        if (!next || next.visit !== props.session()?.visit) return
        // Clear even when locked: the mounted view now owns the prefill, not the next chat.
        setPendingForm(undefined)
        setSelected(undefined)
        setShowRecipes(false)
        setNewForm({ variable: next.variable })
        selectTab("secrets")
      })
      const authenticated = createMemo(() => { generation(); return !!token && status()?.locked === false })
      const lockMode = createMemo(() => {
        const vault = status()
        if (!vault || error() || authenticated()) return undefined
        return vault.initialized ? "unlock" as const : "create" as const
      })
      // Keep form identity across status polls, not across a session visit,
      // client change, or a change from first-run creation to unlock.
      const lockForm = createMemo(() => {
        const mode = lockMode()
        if (!mode) return undefined
        const session = props.session()
        return { mode, visit: session?.visit, directory: session?.directory, client: ctx.client }
      })
      function submitLockForm(form: NonNullable<ReturnType<typeof lockForm>>, input: Parameters<typeof authorize>[0]) {
        return authorize(input, form, () => {
          const session = ctx.sessions.current()
          return alive && mounted && session?.visit === form.visit && session?.directory === form.directory &&
            ctx.client === form.client && lockForm() === form
        })
      }
      function paneStatusLabel() {
        const vault = status()
        return vault ? vault.locked ? "Locked" : `${vault.count} saved` : undefined
      }
      const visible = () => filterSecrets(items() ?? [], search())
      const detailItem = () => items()?.find((item) => item.id === selected())
      const panelVisible = () => {
        const session = props.session()
        return documentVisible() && (props.dialog || (session && ctx.layout.state(panelKey, session) === "visible")) === true
      }
      async function load() {
        const id = ++request
        const directory = props.session()?.directory
        const capability = token
        if (!authenticated() || !capability) { setItems(undefined); setApprovals([]); return }
        try {
          const target = rpc()
          const [catalog, queue] = await Promise.all([
            target.list({ token: capability }, options(directory)),
            target.pendingApprovals({ token: capability }, options(directory)),
          ]) as [{ items: Credential[] }, { approvals: PendingApproval[] }]
          if (!mounted || id !== request || capability !== token) return
          setItems(catalog.items)
          if (selected() && !catalog.items.some(({ id }) => id === selected())) setSelected(undefined)
          setApprovals(queue.approvals)
          setListError(false)
        } catch {
          if (!mounted || id !== request || capability !== token) return
          setItems(undefined)
          setApprovals([])
          setListError(true)
        }
      }
      createEffect(() => {
        props.session()?.directory
        props.session()?.visit
        generation()
        authenticated()
        setItems(undefined)
        setApprovals([])
        setListError(false)
        // Snapshot inputs at request start. Do not remount the detail/editor on
        // every status poll while authorization and the route are unchanged.
        untrack(() => void load())
      })
      const timer = setInterval(() => { if (authenticated()) void load() }, 2500)
      onCleanup(() => clearInterval(timer))

      function captureAccess(eligible: () => boolean) {
        const capability = token
        if (!capability || !authenticated()) return
        const client = ctx.client
        const session = props.session()
        const visit = session?.visit
        const directory = session?.directory
        const active = () => alive && mounted && authenticated() && eligible() &&
          token === capability && client === ctx.client && currentDirectory() === directory &&
          ctx.sessions.current()?.visit === visit
        return { active, target: client.rpc(SecretsRpc), opts: options(directory), capability }
      }

      let auxiliaryRequest = 0
      async function loadAuxiliary() {
        const id = ++auxiliaryRequest
        const wantRecipes = tab() === "secrets" && showRecipes()
        const wantActivity = tab() === "activity"
        const access = captureAccess(() => wantRecipes ? showRecipes() && tab() === "secrets" : tab() === "activity")
        if ((!wantRecipes && !wantActivity) || !access?.active()) return
        if (wantActivity) {
          setActivityPending(true)
          setAuxError(false)
        }
        try {
          if (wantRecipes) {
            const rows = await access.target.recipes({ token: access.capability }, access.opts) as { recipes: RecipeBinding[] }
            if (id !== auxiliaryRequest || !access.active()) return
            setRecipeBindings(rows.recipes)
          } else {
            const rows = await access.target.activity({}, access.opts) as { entries: AuditEvent[] }
            if (id !== auxiliaryRequest || !access.active()) return
            setActivity([...rows.entries].reverse())
          }
          setAuxError(false)
        } catch { if (id === auxiliaryRequest && access.active()) setAuxError(true) }
        finally { if (wantActivity && mounted && id === auxiliaryRequest) setActivityPending(false) }
      }
      createEffect(() => {
        tab(); showRecipes(); generation(); props.session()?.visit; authenticated()
        untrack(() => {
          setRecipeBindings(undefined); setActivity(undefined); setActivityPending(false); setAuxError(false)
          void loadAuxiliary()
        })
      })

      function detailActions() {
        const id = selected()
        if (!id) return
        const access = captureAccess(() => selected() === id && tab() === "secrets" && !newForm() && !showRecipes() && panelVisible())
        if (!access) return
        const { active, capability, opts, target } = access
        async function mutate(operation: () => Promise<unknown>) {
          if (!active()) return false
          try { await operation(); await load(); void refresh(); return true } catch { return false }
        }
        return {
          active,
          update: (item: CredentialInput) => mutate(() => target.update({ token: capability, id, item }, opts)),
          replace: (value: string) => mutate(() => target.replace({ token: capability, id, value }, opts)),
          remove: () => mutate(() => target.remove({ token: capability, id }, opts)),
          async reveal(version: number, passphrase: string) {
            if (!active() || !passphrase) return
            const input = { token: capability, id, version, passphrase }
            try {
              const reply = await target.reveal(input, opts) as { value?: unknown }
              if (active() && detailItem()?.valueVersion === version && typeof reply?.value === "string") return reply.value
            } catch { /* UI uses a fixed error; never forward RPC diagnostics. */ }
            finally { input.passphrase = ""; input.token = "" }
          },
        }
      }

      function recipeActions() {
        const access = captureAccess(() => showRecipes() && tab() === "secrets" && panelVisible())
        if (!access) return
        const { active, capability, opts, target } = access
        async function mutate(operation: () => Promise<unknown>) {
          if (!active()) return false
          try { await operation(); await loadAuxiliary(); return true } catch { return false }
        }
        return {
          active,
          save: (recipe: BuildRecipe, credentialId: string) => mutate(() => target.setRecipe({ token: capability, recipe, credentialId }, opts)),
          remove: (id: string) => mutate(() => target.removeRecipe({ token: capability, id }, opts)),
        }
      }

      function openAuditChat(id: string) {
        // This audit log comes from the local RPC, not the server of a remote tab.
        if (/^ses_[A-Za-z0-9]+$/.test(id)) ctx.tabs.open({ server: "sidecar", id }, { focus: true })
      }

      async function decide(id: string, approved: boolean) {
        if (busy() || !token) return
        setBusy(true)
        try {
          await rpc().decideApproval({ token, id, approved }, options(props.session()?.directory))
          ctx.toast.show({ title: approved ? "Recipe approved" : "Recipe denied", variant: "success" })
        } catch { ctx.toast.show({ title: "Approval is no longer available", variant: "error" }) }
        finally { if (mounted) { setBusy(false); void load() } }
      }
      async function add(item: CredentialInput, value: string) {
        if (!token) return false
        try {
          await rpc().add({ token, item, value }, options(props.session()?.directory))
          void refresh()
          if (mounted) void load()
          return true
        } catch { return false }
        finally { value = "" }
      }

      function settingsActions() {
        const capability = token
        if (!capability || !authenticated()) return
        const client = ctx.client
        const session = props.session()
        const visit = session?.visit
        const directory = session?.directory
        const active = () => alive && mounted && tab() === "settings" && authenticated() &&
          token === capability && client === ctx.client && currentDirectory() === directory &&
          ctx.sessions.current()?.visit === visit
        const target = client.rpc(SecretsRpc)
        const opts = options(directory)
        return {
          active,
          async setAutoLock(minutes: VaultStatus["idleMinutes"]) {
            if (!active()) return false
            try {
              const reply = await target.setAutoLock({ token: capability, minutes }, opts) as { ok?: unknown }
              return reply?.ok === true
            } catch { return false }
            finally { if (alive) await refresh() }
          },
          async change(input: { old: string; next: string; confirmation: string }) {
            if (!active()) return false
            const payload = { token: capability, ...input }
            try {
              const reply = await target.change(payload, opts) as { token?: unknown }
              if (alive && token === capability && ctx.client === client) {
                if (typeof reply?.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(reply.token)) {
                  invalidate()
                  return false
                }
                token = reply.token
                bump((n) => n + 1)
              }
              return true
            } catch { return false }
            finally {
              payload.old = payload.next = payload.confirmation = payload.token = ""
              if (alive) await refresh()
            }
          },
          async reset(confirmation: string) {
            if (!active()) return false
            try {
              const reply = await target.reset({ token: capability, confirmation }, opts) as { ok?: unknown }
              if (reply?.ok !== true) return false
              if (alive && token === capability && ctx.client === client) invalidate()
              return true
            } catch { return false }
            finally { if (alive) await refresh() }
          },
        }
      }

      return (
        <section class="opencode-secrets" classList={{ "opencode-secrets-dialog-content": props.dialog === true }} aria-label="Secrets">
          <header class="opencode-secrets-header">
            <Show when={paneHeading()}>
              <ui.IconButton icon="arrow-left" label="Back to secrets" onClick={() => paneHeading()?.back()} />
            </Show>
            <div class="opencode-secrets-heading">
              <Show when={!props.dialog || paneHeading() || (authenticated() && tab() === "activity")}>
                <h2>{paneHeading()?.title ?? (authenticated() && tab() === "activity" ? "Vault activity" : "Secrets")}</h2>
              </Show>
              <Show when={paneStatusLabel()}><small>{paneStatusLabel()}</small></Show>
            </div>
            <Show when={authenticated()}>
              <div class="opencode-secrets-actions opencode-secrets-header-actions">
                <ui.Button variant="ghost" size="small" onClick={() => void lock()}>Lock vault</ui.Button>
                <Show when={tab() === "secrets" && !newForm() && !selected() && !showRecipes()}>
                  <ui.Button variant="ghost" size="small" onClick={() => setShowRecipes(true)}>Build recipes</ui.Button>
                  <ui.Button variant="contrast" size="small" onClick={() => setNewForm({ variable: "" })}>New secret</ui.Button>
                </Show>
                <Show when={paneHeading()}>{paneHeading()?.actions()}</Show>
                <Show when={tab() === "activity"}>
                  <ui.Button variant="contrast" size="small" busy={activityPending()} disabled={activityPending()}
                    onClick={() => { if (!activityPending()) void loadAuxiliary() }}>
                    {activityPending() ? "Refreshing activity…" : "Refresh activity"}
                  </ui.Button>
                </Show>
              </div>
            </Show>
          </header>
          <Show when={!error()} fallback={<div class="opencode-secrets-field">
            <p role="alert">{SERVICE_UNAVAILABLE}</p>
            <div><ui.Button variant="contrast" onClick={() => { setError(undefined); void refresh() }}>Retry</ui.Button></div>
          </div>}>
            <Show when={status()} fallback={<div role="status" aria-label="Loading vault"><ui.Loader /></div>}>
              <Show when={authenticated()} fallback={
                <Show when={lockForm()} keyed>{(form) =>
                  <LockView ui={ui} create={form.mode === "create"} retrySeconds={status()?.retrySeconds ?? 0}
                    submit={(input) => submitLockForm(form, input)} />
                }</Show>
              }>
                <div class="opencode-secrets-tabs" role="tablist" aria-label="Vault views">
                  <For each={tabs}>{({ key, label }) => (
                    <button type="button" role="tab" id={`${tabID}-${key}`} aria-controls={`${tabID}-body`}
                      aria-selected={tab() === key} tabIndex={tab() === key ? 0 : -1}
                      ref={(node) => { tabButtons[key] = node }} onClick={() => selectTab(key)}
                      onKeyDown={(event) => {
                        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
                        event.preventDefault()
                         const index = tabs.findIndex((entry) => entry.key === key)
                         const next = event.key === "Home" ? tabs[0].key : event.key === "End" ? tabs[tabs.length - 1].key
                           : tabs[(index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length].key
                        selectTab(next)
                        tabButtons[next]?.focus()
                      }}>{label}</button>
                  )}</For>
                </div>
                <div class="opencode-secrets-tabbody" role="tabpanel" id={`${tabID}-body`} aria-labelledby={`${tabID}-${tab()}`}>
                 <Show when={tab() === "secrets"} fallback={<Show when={tab() === "settings"}
                    fallback={<ActivityView ui={ui} entries={activity()} failed={auxError()} pending={activityPending()} openChat={openAuditChat} />}>
                    <VaultSettings ctx={ctx} idle={status()?.idleMinutes ?? 0} actions={settingsActions} />
                 </Show>}>
                 <Show when={!showRecipes()} fallback={<RecipeView ctx={ctx} credentials={items() ?? []}
                   bindings={recipeBindings()} failed={auxError() || listError()} retry={() => { void load(); void loadAuxiliary() }}
                    back={() => setShowRecipes(false)} mountHeading={mountHeading} actions={recipeActions} />}>
                 <Show when={!selected()} fallback={<Show when={detailItem()} fallback={<div role="status"><ui.Loader size="small" /></div>}>{(item) =>
                   <SecretDetail ctx={ctx} item={item()} project={props.session()?.directory}
                     existing={(items() ?? []).filter(({ id }) => id !== item().id).map(({ variable }) => variable)}
                      visible={panelVisible()} back={() => setSelected(undefined)} mountHeading={mountHeading} actions={detailActions} />
                 }</Show>}>
                 <Show when={newForm()} keyed fallback={<>
                   <Show when={approvalIDs().length > 0}>
                     <h3>Pending approvals</h3>
                     <For each={approvalIDs()}>{(id) => (
                      <Show when={approvalsByID().get(id)}>{(entry) => {
                       const pending = () => entry().request
                       return (
                       <div class="opencode-secrets-field">
                         <p><strong>{pending().operation}</strong> · {pending().variable} · version {pending().valueVersion}</p>
                         <small>{pending().destination} at {pending().ref}</small>
                         <small>{pending().project} · {pending().agent} · {pending().sessionID}</small>
                         <small>Recipe revision: {pending().recipeRevision} · Expires {new Date(entry().expiresAt).toLocaleTimeString()}</small>
                        <div class="opencode-secrets-actions">
                          <ui.Button variant="neutral" disabled={busy()} onClick={() => void decide(id, true)}>Approve once</ui.Button>
                          <ui.Button variant="ghost" disabled={busy()} onClick={() => void decide(id, false)}>Deny</ui.Button>
                        </div>
                       </div>
                       )
                      }}</Show>
                     )}</For>
                  </Show>
                  <ui.TextInput label="Search secrets" type="search" placeholder="Search secrets" value={search()} onInput={setSearch} />
                  <Show when={!listError()} fallback={<div class="opencode-secrets-field">
                    <p role="alert">Unable to load secrets. Unlock again if this window lost access.</p>
                    <div><ui.Button variant="ghost" onClick={invalidate}>Unlock again</ui.Button></div>
                  </div>}>
                    <Show when={items()} fallback={<div role="status" aria-label="Loading secrets"><ui.Loader size="small" /></div>}>
                      <For each={visible()} fallback={<p>{search() ? "No matching secrets." : "No secrets saved."}</p>}>
                         {(item) => <div class="opencode-secrets-field">
                           <div><ui.Button variant="ghost" onClick={() => setSelected(item.id)}>{item.name}</ui.Button></div>
                          <small>{item.variable} · {item.policy === "ask" ? "Ask" : item.policy === "allow" ? "Always allow" : "Deny"} · {item.projects.length ? "Project limited" : "All projects"}</small>
                          <small>{item.lastUsedAt === null ? "Never used" : `Last used ${new Date(item.lastUsedAt).toLocaleString()}`}</small>
                        </div>}
                      </For>
                    </Show>
                  </Show>
                </>}>
                   {(form) => <NewSecretView ui={ui} initialVariable={form.variable} project={props.session()?.directory}
                     existing={(items() ?? []).map(({ variable }) => variable)}
                    submit={add} cancel={() => setNewForm(undefined)} saved={() => { setNewForm(undefined); ctx.toast.show({ title: "Secret added", variant: "success" }) }} />}
                 </Show>
                 </Show>
                 </Show>
                 </Show>
                </div>
              </Show>
            </Show>
          </Show>
        </section>
      )
    }

    ctx.add(Style, css)
    ctx.add(Panel, {
      id: "main", region: "side", width: 560,
      mobile: { title: "Secrets", kind: "menu", order: 48, icon: "lock" },
      list: (input) => input.open.includes("main") ? [panelTab] : [],
      render: (input) => <VaultPane session={() => input.session} />,
    })
    ctx.add(MenuItem, (): MenuItem => {
      const session = ctx.sessions.current()
      return {
        menu: "session.panel", id: "open", title: "Secrets", icon: "lock", order: 35,
        keybind: `${ctx.id}.open`, opened: !!session && ctx.layout.state(panelKey, session) !== "closed",
        run: () => open(),
      }
    })
    ctx.add(Command, { id: "open", title: "Open secrets", section: "session", bind: OPEN_KEYBIND, run: () => open() })
    ctx.add(Command, (): Command => ({
      id: "lock", title: "Lock vault", enabled: (generation(), !!token) && status()?.locked === false, run: lock,
    }))
    ctx.add(Command, { id: "unlock", title: "Unlock vault", run: () => open() })
    ctx.add(Command, {
      id: "add", title: "Add secret", section: "session", slash: { name: "secret", arguments: true },
      run: (input) => {
        const variable = credentialRequest(input)
        if (input?.trim() && !variable) {
          ctx.toast.show({ title: "Enter a valid secret variable name", variant: "error" })
          return
        }
        open(ctx.sessions.current(), variable ?? "")
      },
    })
    function headerLabel() {
      // Snapshot once: separately compiled JSX branches can re-run while
      // a session change clears the previous vault status.
      const vault = status()
      if (!vault) return "Secrets"
      return vault.locked ? "Secrets · Locked" : `Secrets · ${vault.count}`
    }
    ctx.add(Slot, {
      at: "session.header", order: 24,
      render: (input) => <ui.Button variant="ghost-muted" size="small" icon="lock" onClick={() => open(input.session)}>
        {headerLabel()}
      </ui.Button>,
    })

    addSidebarEntry(ctx, { id: ctx.id, title: "Secrets", icon: "lock", order: 24, panelKey, fallback: () => open() })

    createEffect(() => {
      const client = ctx.client
      const events = client.rpc(SecretsRpc).events
      const atCurrent = (id: string) => ctx.sessions.current()?.id === id
      const stop = [
        events.on("unlock-requested", ({ data }) => {
          const { sessionID } = data as { sessionID: string }
          if (atCurrent(sessionID)) ctx.toast.show({ title: "Secrets vault is locked", actions: [{ label: "Unlock", run: () => {
            if (atCurrent(sessionID)) open()
          } }] })
        }),
        events.on("secret-requested", ({ data }) => {
          const { sessionID, variable: input } = data as { sessionID: string; variable: string }
          const variable = credentialRequest(input)
          if (variable && atCurrent(sessionID)) ctx.toast.show({ title: `Secret requested: ${variable}`, actions: [{ label: "Add secret", run: () => {
            if (atCurrent(sessionID)) open(ctx.sessions.current(), variable)
          } }] })
        }),
        events.on("approval-requested", () => {
          if (token) ctx.toast.show({ title: "Check pending recipe approvals", actions: [{ label: "Open secrets", run: () => {
             ctx.stores.ui.update((draft) => { draft.tab = "secrets" })
            open()
          } }] })
        }),
      ]
      onCleanup(() => stop.forEach((dispose) => dispose()))
    })
    createEffect(() => {
      const visit = ctx.sessions.current()?.visit
      untrack(() => { if (pendingForm()?.visit !== visit) setPendingForm(undefined) })
    })
    createEffect(() => {
      statusDirectory()
      const client = ctx.client
      untrack(() => {
        if (client !== lastClient) { lastClient = client; invalidate() }
        setStatus(undefined)
        setError(undefined)
        void refresh(true)
      })
    })
    const timer = setInterval(() => { if (!statusRequest && (status() || !error())) void refresh() }, 1000)
    return () => { alive = false; statusRequest?.abort(); token = undefined; clearInterval(timer); fallback?.close() }
}

export default Plugin.define({ ...definition, setup })
