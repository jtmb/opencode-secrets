// Secrets' Psychoscript views for OpenCode 2.6 (card 12.5): the side panel (Secrets, Activity, Settings tabs; create /
// unlock, catalog, secret detail and editor, build recipes, pending approvals, activity and settings) plus the
// reveal/copy and change-passphrase dialogs. Ported from the 2.5 SolidJS views (src/gui.tsx, src/views/*.tsx).
// Browser password fills are withdrawn on 2.6 (plan Q3 default); there is no pending sign-ins section.
"use strict"

const helpers = require("./ui")
const ui = helpers.ui
const core = require("./core")
const TONE = helpers.TONE
const body = helpers.body
const meta = helpers.meta
const title = helpers.title
const screen = helpers.screen
const button = helpers.button
const iconButton = helpers.iconButton
const field = helpers.field
const titled = helpers.titled
const alertLine = helpers.alert
const section = helpers.section
const card = helpers.card
const formatWhen = helpers.formatWhen

const TABS = [
  { id: "secrets", label: "Secrets" },
  { id: "activity", label: "Activity" },
  { id: "settings", label: "Settings" },
]
const POLICY_LABEL = { ask: "Ask each time", allow: "Always allow", deny: "Deny" }
// The row dot reads the policy at a glance: allowed green, asks blue, denied red.
const POLICY_TONE = { ask: TONE.info, allow: TONE.success, deny: TONE.danger }
const DECISION_LABEL = {
  allowed: "Allowed", approved: "Approved", denied: "Denied", locked: "Locked",
  out_of_scope: "Outside project scope", not_allowed: "Not allowed",
}

function changed() { return undefined }

// ---- lock / create form ---------------------------------------------------------------------------------------------
function lockView(state, create, retrySeconds) {
  const s = state.s
  const ed = state.editors
  const value = ed.lockPassphrase.Text()
  const confirm = ed.lockConfirm.Text()
  const creation = core.passphraseState(value, confirm, s.lockAck, s.lockBusy)
  const ready = coreReady(state, create, retrySeconds)
  const buttonText = retrySeconds > 0 ? core.retryLabel(retrySeconds)
    : create ? (s.lockBusy ? "Creating vault…" : creation.label)
      : (s.lockBusy ? "Unlocking…" : "Unlock")
  const items = [ui.col({ key: "lock-heading", gap: 6, pb: 4 }, [
    ui.row({ key: "lock-heading-row", gap: 8, align: "center" }, [
      ui.icon(create ? "shield" : "lock", { key: "lock-icon", size: 16, color: "icon-weak" }),
      title(create ? "Create your vault" : "Vault locked", "lock-title"),
    ]),
    body(create ? "Choose a master passphrase to encrypt the vault. There is no passphrase recovery."
      : "Enter the master passphrase to use your secrets.", "lock-intro", { color: TONE.muted, wrap: true }),
  ])]
  items.push(titled("lock-passphrase-field", "Master passphrase", field("lock-passphrase", "Master passphrase", ed.lockPassphrase, {
    secure: true, disabled: s.lockBusy,
    onSubmit: function () { void state.submitLock(create, retrySeconds) },
  }), create ? creation.hint : undefined))
  if (create) {
    items.push(titled("lock-confirm-field", "Confirm passphrase", field("lock-confirm", "Confirm passphrase", ed.lockConfirm, {
      secure: true, disabled: s.lockBusy,
      onSubmit: function () { void state.submitLock(create, retrySeconds) },
    }), creation.match))
    items.push(ui.row({ key: "lock-ack-row", gap: 8, align: "center" }, [
      body("I understand there is no passphrase recovery", "lock-ack-label", { grow: 1, minW: 0, wrap: true }),
      ui.switch({ key: "lock-ack", label: "I understand there is no passphrase recovery", checked: s.lockAck, disabled: s.lockBusy,
        onChange: function (ev) { s.lockAck = !!(ev && ev.checked); state.bump() } }),
    ]))
  }
  items.push(ui.row({ key: "lock-remember-row", gap: 8, align: "center" }, [
    body("Keep unlocked after restarts on this computer", "lock-remember-label", { grow: 1, minW: 0, wrap: true }),
    ui.switch({ key: "lock-remember", label: "Keep unlocked after restarts on this computer", checked: s.lockRemember, disabled: s.lockBusy,
      onChange: function (ev) { s.lockRemember = !!(ev && ev.checked); state.bump() } }),
  ]))
  if (s.lockFailed) items.push(alertLine("lock-failed", create ? "Unable to create vault." : "Unable to unlock vault."))
  items.push(ui.row({ key: "lock-actions", gap: 8 }, [
    button("lock-submit", buttonText, { variant: "contrast", size: "normal", loading: s.lockBusy, disabled: !ready, onPress: function () { void state.submitLock(create, retrySeconds) } }),
  ]))
  // A readable form width inside a wide panel; it still shrinks with the panel.
  return ui.col({ key: "lock-form", gap: 12, w: "full", maxW: 460 }, items)
}
function coreReady(state, create, retrySeconds) {
  const ed = state.editors
  const s = state.s
  const value = ed.lockPassphrase.Text()
  const confirm = ed.lockConfirm.Text()
  const creation = core.passphraseState(value, confirm, s.lockAck, s.lockBusy)
  return retrySeconds <= 0 && !s.lockBusy && (create ? creation.ready : value.length > 0 && value.length <= 1024)
}

// ---- requests: one use of a secret, decided by the owner ------------------------------------------------------------
// Where the secret goes is the largest text; both decisions carry the same weight, so refusing is as easy as approving.
// Nothing here is shortened: a clipped command or folder could hide what gets access. Plain text only wraps between
// words, so a value with one long unbroken part goes in a code block, which wraps at any character.
function whole(value, key, text) {
  return value.split(/\s/).some(function (part) { return part.length > 24 }) ? ui.code({ key: key, content: value, language: "bash", wrap: true }) : text(value, key)
}
function requestView(state, entry) {
  const s = state.s
  const pending = entry.request || {}
  const args = Array.isArray(pending.args) ? pending.args : undefined
  const variable = String(pending.variable || "")
  const target = args ? core.commandLine({ command: String(pending.destination || ""), args: args }) : String(pending.destination || "")
  const deciding = s.approvalDeciding && s.approvalDeciding.id === entry.id ? s.approvalDeciding : undefined
  const fact = function (id, name, value) {
    return ui.row({ key: "request-" + id + ":" + entry.id, gap: 12, py: 2 }, [
      body(name, "request-" + id + "-name:" + entry.id, { w: 104, shrink: false, color: TONE.muted }),
      ui.box({ key: "request-" + id + "-cell:" + entry.id, grow: 1, minW: 0 }, [whole(value, "request-" + id + "-value:" + entry.id, function (text, key) {
        return body(text, key, { wrap: true, selectable: true, color: TONE.strong })
      })]),
    ])
  }
  return ui.col({ key: "approval:" + entry.id, gap: 10, minW: 0, w: "full", role: "group", label: "Request to use " + variable }, [
    title("Allow one use of " + variable + "?", "approval-title:" + entry.id, { wrap: true, role: "heading" }),
    ui.col({ key: "approval-target:" + entry.id, gap: 4, px: 12, py: 10, w: "full", minW: 0, fill: "surface-2", border: "border-weak", borderWidth: 0.5, radius: 8 }, [
      meta(args ? "Runs this command with the secret on its input" : "Destination", "approval-target-label:" + entry.id, { wrap: true }),
      whole(target, "approval-dest:" + entry.id, function (text, key) { return screen(text, key, { wrap: true, selectable: true, mono: !!args }) }),
      body(args ? "Working directory" : "Reference", "approval-ref-label:" + entry.id, { color: TONE.muted }),
      whole(core.visibleText(String(pending.ref || "")), "approval-ref:" + entry.id, function (text, key) { return body(text, key, { wrap: true, selectable: true, color: TONE.strong }) }),
      args && pending.newline ? body("A newline is added after the value.", "approval-newline:" + entry.id, { wrap: true, color: TONE.strong }) : null,
    ].filter(Boolean)),
    ui.col({ key: "approval-facts:" + entry.id, gap: 0, w: "full", minW: 0 }, [
      fact("recipe", "Recipe", String(pending.operation || "") + " · revision " + String(pending.recipeRevision || "")),
      fact("project", "Project", String(pending.project || "")),
      fact("who", "Requested by", String(pending.agent || "") + " · " + String(pending.sessionID || "")),
      fact("version", "Secret version", String(pending.valueVersion == null ? "" : pending.valueVersion)),
      fact("expires", "Expires", formatWhen(entry.expiresAt) + " local time"),
    ]),
    ui.row({ key: "approval-actions:" + entry.id, gap: 8 }, [
      button("approve:" + entry.id, deciding && deciding.approved ? "Approving…" : "Approve once", { variant: "neutral", size: "normal", label: "Approve one use of " + variable, disabled: s.approvalBusy, onPress: function () { void state.decideApproval(entry.id, true) } }),
      button("deny:" + entry.id, deciding && !deciding.approved ? "Denying…" : "Deny", { variant: "neutral", size: "normal", label: "Deny this use of " + variable, disabled: s.approvalBusy, onPress: function () { void state.decideApproval(entry.id, false) } }),
    ]),
    meta("This decision applies only to this request.", "approval-scope:" + entry.id, { wrap: true }),
  ])
}
function requestsView(state) {
  const s = state.s
  if (s.listError) return listErrorView(state)
  const expired = s.approvalExpired.map(function (entry) {
    return meta("The request for " + entry.variable + " expired. The secret was not used.", "request-expired:" + entry.id, { wrap: true, role: "status" })
  })
  if (!s.approvals || !s.approvals.length) {
    if (s.items === undefined) {
      return ui.row({ key: "loading-requests", role: "status", label: "Loading requests", gap: 8, align: "center", py: 16 }, [
        ui.loader({ key: "loading-requests-loader", size: 16 }),
        meta("Loading requests…", "loading-requests-text"),
      ])
    }
    if (expired.length) return ui.col({ key: "requests", gap: 8, pt: 4, w: "full", minW: 0 }, expired.concat([body("No requests waiting.", "requests-none", { wrap: true })]))
    return helpers.emptyState("requests-empty", "shield", "No requests waiting.", "A recipe whose secret is set to Ask each time waits here for your decision.")
  }
  const items = expired
  s.approvals.forEach(function (entry, index) {
    if (index) items.push(helpers.rule("approval-rule:" + entry.id))
    items.push(requestView(state, entry))
  })
  return ui.col({ key: "requests", gap: 16, pt: 4, w: "full", minW: 0 }, items)
}
function listErrorView(state) {
  return ui.col({ key: "list-error", gap: 8 }, [
    alertLine("list-error-text", "Unable to load secrets. Unlock again if this window lost access."),
    ui.row({ key: "list-error-actions", gap: 8 }, [
      button("unlock-again", "Unlock again", { variant: "contrast", onPress: function () { state.invalidate() } }),
    ]),
  ])
}

// ---- secrets catalog ----------------------------------------------------------------------------------
function catalogView(state) {
  const s = state.s
  const ed = state.editors
  const items = []
  if (s.approvals && s.approvals.length) {
    const count = s.approvals.length
    items.push(ui.row({ key: "approvals-notice", role: "status", gap: 12, px: 12, py: 8, align: "center", wrap: true, fill: "surface-2", border: TONE.warning, borderWidth: 0.5, radius: 8 }, [
      body(count === 1 ? "1 request is waiting for your decision." : count + " requests are waiting for your decision.", "approvals-notice-text", { grow: 1, minW: 160, wrap: true, color: TONE.strong }),
      button("review-requests", "Review", { variant: "contrast", label: "Review requests", onPress: function () { state.setTab("requests") } }),
    ]))
  }
  // An empty vault has nothing to search; the box returns with the first secret (or while a query is still typed).
  const searchable = !(Array.isArray(s.items) && s.items.length === 0 && !ed.search.Text())
  if (searchable) items.push(field("search", "Search secrets", ed.search, {
    placeholder: "Search secrets", icon: "magnifying-glass", clearable: true,
  }))
  if (s.listError) {
    items.push(listErrorView(state))
  } else if (s.items === undefined) {
    items.push(ui.row({ key: "loading-secrets", role: "status", label: "Loading secrets", gap: 8, align: "center", py: 16 }, [
      ui.loader({ key: "loading-secrets-loader", size: 16 }),
      meta("Loading secrets…", "loading-secrets-text"),
    ]))
  } else {
    const query = ed.search.Text()
    const visible = core.filterSecrets(s.items, query)
    if (!visible.length) {
      items.push(query
        ? helpers.emptyState("secrets-empty", "magnifying-glass", "No matching secrets.", "Try a different name or variable.")
        : helpers.emptyState("secrets-empty", "lock", "No secrets saved.", "Add a secret so agents can use it without seeing its value.",
          [button("empty-new-secret", "New secret", { variant: "neutral", icon: "plus", onPress: function () { state.startNewSecret("") } })]))
    } else {
      const rows = visible.map(function (item) {
        const used = item.lastUsedAt === null || item.lastUsedAt === undefined ? "Never used" : "Last used " + formatWhen(item.lastUsedAt)
        return helpers.listRow("open-secret:" + item.id, "Open " + item.name, function () { state.selectItem(item.id) }, [
          helpers.dot(POLICY_TONE[item.policy] || TONE.faint, "secret-dot:" + item.id),
          ui.col({ key: "secret:" + item.id, gap: 2, grow: 1, minW: 0 }, [
            ui.row({ key: "secret-head", gap: 8, align: "center" }, [
              title(item.name, "secret-name:" + item.id, { grow: 1, minW: 0, truncate: true }),
              meta(used, "secret-used:" + item.id, { noWrap: true, shrink: false }),
            ]),
            meta(item.variable + " · " + (POLICY_LABEL[item.policy] || item.policy) + " · " + (item.projects && item.projects.length ? "Project limited" : "All projects"), "secret-meta:" + item.id, { truncate: true }),
          ]),
        ])
      })
      items.push(ui.col({ key: "secret-rows", gap: 2, role: "list", label: "Saved secrets" }, rows))
    }
  }
  return ui.col({ key: "secrets-list", gap: 8, grow: 1, minW: 0 }, items)
}

// ---- new / edit secret form -----------------------------------------------------------------------------------------
function newSecretView(state, editing, projectDirectory) {
  const s = state.s
  const ed = state.editors
  const busy = s.secretBusy
  const projectInput = ed.secretProject.Text()
  const canAddProject = core.validProject(projectInput) && s.secretProjects.length < 32 && s.secretProjects.indexOf(projectInput) < 0
  const ready = state.secretFormReady(editing)
  const items = [
    titled("secret-name-field", "Name", field("secret-name", "Name", ed.secretName, { disabled: busy })),
    titled("secret-variable-field", "Variable name", field("secret-variable", "Variable name", ed.secretVariable, { disabled: busy })),
    titled("secret-description-field", "Description", field("secret-description", "Description", ed.secretDescription, { disabled: busy }), "Do not put credentials in names or descriptions."),
  ]
  if (!editing) {
    items.push(titled("secret-value-field", "Credential value", ui.col({ key: "secret-value-wrap", gap: 6 }, [
      field("secret-value", "Credential value", ed.secretValue, { secure: !s.secretShowValue, disabled: busy }),
      ui.row({ key: "secret-value-actions", gap: 8 }, [
        button("secret-toggle-value", s.secretShowValue ? "Hide value" : "Show value", { variant: "neutral", icon: s.secretShowValue ? "outline-eye-slash" : "outline-eye", disabled: busy, onPress: function () { state.setSecretShowValue(!s.secretShowValue) } }),
      ]),
    ])))
  }
  items.push(titled("secret-policy-field", "Approval policy", ui.select({
    key: "secret-policy", label: "Approval policy", value: s.secretPolicy, disabled: busy,
    options: core.POLICIES.map(function (option) { return { value: option.value, label: option.label } }),
    onChange: function (ev) { if (ev && typeof ev.value === "string") state.setSecretPolicy(ev.value) },
  })))
  // Project limits
  const projectParts = [
    title("Project limits", "project-limits-title"),
    meta(s.secretProjects.length ? "Only these directories and their subdirectories can use this secret." : "This secret is available in all projects.", "project-limits-hint", { wrap: true }),
  ]
  s.secretProjects.forEach(function (path, index) {
    projectParts.push(ui.row({ key: "project:" + index, gap: 8, align: "center" }, [
      ui.text("{1}", { key: "project-path:" + index, grow: 1, minW: 0, size: 13, weight: 440, lineHeight: 18, mono: true, truncate: true }, path),
      iconButton("remove-project:" + index, "close-small", "Remove project " + path, { disabled: busy, onPress: function () { state.removeSecretProject(path) } }),
    ]))
  })
  projectParts.push(field("secret-project", "Project directory", ed.secretProject, {
    placeholder: "Absolute project directory", disabled: busy,
    onSubmit: function () { state.addSecretProject(ed.secretProject.Text().trim()) },
  }))
  projectParts.push(ui.row({ key: "project-actions", gap: 8 }, [
    button("add-project", "Add project", { variant: "neutral", disabled: busy || !canAddProject, onPress: function () { state.addSecretProject(projectInput) } }),
    projectDirectory ? button("use-current-project", "Use current project", { variant: "ghost", disabled: busy || projectDirectory.length > 1024 || s.secretProjects.indexOf(projectDirectory) >= 0, onPress: function () { state.addSecretProject(projectDirectory) } }) : null,
  ].filter(Boolean)))
  items.push(ui.col({ key: "project-limits", gap: 6 }, projectParts))
  if (s.secretFailed) items.push(alertLine("secret-failed", editing ? "Unable to save secret details." : "Unable to add secret. Check the name and enter the value again."))
  items.push(ui.row({ key: "secret-actions", gap: 8 }, [
    button("secret-cancel", "Cancel", { variant: "ghost", onPress: function () { state.cancelSecretForm() } }),
    button("secret-submit", editing ? "Save details" : "Add secret", { variant: "contrast", size: "normal", loading: busy, disabled: !ready, onPress: function () { void state.submitSecretForm(editing) } }),
  ]))
  return ui.col({ key: "secret-form", gap: 12, w: "full", maxW: 560, minW: 0 }, items)
}

// ---- secret detail --------------------------------------------------------------------------------------------------
function detailView(state, item, projectDirectory) {
  const s = state.s
  const ed = state.editors
  if (s.detailMode === "edit") return newSecretView(state, item, projectDirectory)
  if (s.detailMode === "replace") {
    const readyReplace = core.validSecretValue(ed.replaceValue.Text())
    return ui.col({ key: "replace-form", gap: 12, w: "full", maxW: 560, minW: 0 }, [
      titled("replace-value-field", "New credential value", field("replace-value", "New credential value", ed.replaceValue, { secure: !s.replaceShow, disabled: s.replaceBusy })),
      ui.row({ key: "replace-actions", gap: 8 }, [
        button("replace-toggle", s.replaceShow ? "Hide value" : "Show value", { variant: "neutral", icon: s.replaceShow ? "outline-eye-slash" : "outline-eye", onPress: function () { state.setReplaceShow(!s.replaceShow) } }),
        button("replace-cancel", "Cancel", { variant: "ghost", onPress: function () { state.cancelReplace() } }),
        button("replace-submit", "Replace value", { variant: "contrast", size: "normal", loading: s.replaceBusy, disabled: !readyReplace || s.replaceBusy, onPress: function () { void state.submitReplace(item) } }),
      ]),
      s.detailError ? alertLine("replace-error", s.detailError) : null,
    ].filter(Boolean))
  }
  const rows = []
  const addRow = function (id, name, value) { if (rows.length) rows.push(helpers.rule("detail-rule:" + id)); rows.push(helpers.row("detail-row:" + id, name, value)) }
  addRow("variable", "Variable", item.variable)
  addRow("description", "Description", item.description || "None")
  addRow("policy", "Policy", POLICY_LABEL[item.policy] || item.policy)
  addRow("projects", "Projects", item.projects && item.projects.length ? item.projects.join("\n") : "All projects")
  addRow("sites", "Trusted sign-in sites", item.sites && item.sites.length ? item.sites.join("\n") : "None (every site asks)")
  addRow("version", "Value version", String(item.valueVersion))
  addRow("last-used", "Last used", item.lastUsedAt === null || item.lastUsedAt === undefined ? "Never" : formatWhen(item.lastUsedAt))
  addRow("uses", "Uses", String(item.useCount))
  const items = [
    section("credential-value", "Credential value", [card("credential-card", [
      ui.row({ key: "credential-row", gap: 12, py: 10, align: "center", wrap: true }, [
        ui.row({ key: "credential-text", gap: 8, align: "center", grow: 1, minW: 160 }, [
          ui.icon(s.revealValue !== undefined ? "outline-eye" : "outline-eye-slash", { key: "credential-icon", size: 14, color: "icon-weak" }),
          s.revealValue !== undefined
            ? ui.text("{1}", { key: "revealed-value", size: 13, weight: 440, lineHeight: 18, mono: true, selectable: true, wrap: true, grow: 1, minW: 0, color: TONE.strong }, s.revealValue)
            : body("Value hidden. Reveal shows it for 30 seconds.", "value-hidden", { color: TONE.muted, wrap: true, grow: 1, minW: 0 }),
        ]),
        ui.row({ key: "credential-actions", gap: 8, align: "center" }, [
          s.copied ? meta("Copied!", "copied-label", { color: TONE.success }) : null,
          button("copy", "Copy", { variant: "neutral", icon: "outline-copy", label: "Copy value", disabled: s.dialogBusy, onPress: function () { state.openSecretConfirm("copy") } }),
          button("reveal", s.revealValue === undefined ? "Reveal" : "Hide", {
            variant: "contrast", label: s.revealValue === undefined ? "Reveal value" : "Hide value", loading: s.dialogBusy && s.confirmSecret === undefined,
            disabled: s.dialogBusy, onPress: function () { if (s.revealValue === undefined) state.openSecretConfirm("reveal"); else state.hideRevealNow() },
          }),
        ].filter(Boolean)),
      ]),
    ])]),
    section("detail-section", "Details", [card("detail-rows", rows)]),
  ]
  if (s.detailError) items.push(alertLine("detail-error", s.detailError))
  return ui.col({ key: "secret-detail:" + item.id, gap: 16, w: "full", minW: 0 }, items)
}

// ---- build recipes --------------------------------------------------------------------------------------------------
async function deleteRecipeFlow(state, binding) {
  const s = state.s
  if (s.recipeBusy) return
  let ok = false
  try {
    ok = await state.services.Dialog.ConfirmAsync({ title: "Delete build recipe?", body: "This removes the binding without deleting the credential.", confirmLabel: "Delete recipe", destructive: true }) === true
  } catch (error) { ok = false }
  if (!ok) return
  s.recipeBusy = true
  s.recipeListError = ""
  state.bump()
  const removed = await state.removeRecipe(binding.recipe.id)
  s.recipeBusy = false
  if (removed) state.toast({ title: "Build recipe deleted", variant: "success" })
  else s.recipeListError = "Unable to delete build recipe."
  state.bump()
}
async function openRecipeMenu(state, binding) {
  const Menu = state.services.Menu
  if (!Menu || typeof Menu.OpenAsync !== "function") return
  let choice
  try {
    choice = await Menu.OpenAsync({ anchorKey: "recipe-menu:" + binding.recipe.id, label: "Actions for " + binding.recipe.id, items: [{ id: "edit", title: "Edit recipe…" }, { id: "delete", title: "Delete recipe…" }] })
  } catch (error) { return }
  if (choice === "edit") state.startEditRecipe(binding)
  else if (choice === "delete") void deleteRecipeFlow(state, binding)
}
function recipeFormView(state) {
  const s = state.s
  const ed = state.editors
  const binding = s.recipeEdit && s.recipeEdit.binding ? s.recipeEdit.binding : undefined
  const credentials = s.items || []
  const validated = state.validateRecipeDraft(binding ? { binding: binding } : {})
  const isCommand = s.recipeKind === "command"
  const items = [
    ui.row({ key: "recipe-form-hint-row", gap: 0, minW: 0 }, [
      meta(isCommand
        ? "Fixed command only. The bound credential is written to the command's stdin and closed; it never appears in arguments, environment or files."
        : "GitHub Actions only. Define the repository, workflow and ref; credentials are never passed as workflow inputs.", "recipe-form-hint", { wrap: true, shrink: true, grow: 1, minW: 0 }),
    ]),
    titled("recipe-id-field", "Recipe ID", field("recipe-id", "Recipe ID", ed.recipeId, { disabled: s.recipeBusy || !!binding })),
    titled("recipe-kind-field", "Kind", ui.select({
      key: "recipe-kind", label: "Kind", value: s.recipeKind, disabled: s.recipeBusy,
      options: [{ value: "github-actions-dispatch", label: "GitHub Actions" }, { value: "command", label: "Command" }],
      onChange: function (ev) { if (ev && typeof ev.value === "string") state.setRecipeKind(ev.value) },
    })),
  ]
  if (isCommand) {
    items.push(titled("recipe-command-field", "Command", field("recipe-command", "Command", ed.recipeCommand, { disabled: s.recipeBusy }),
      "Absolute path to the executable. No shell is used."))
    items.push(titled("recipe-args-field", "Arguments (JSON list)", field("recipe-args", "Arguments (JSON list)", ed.recipeArgs, { disabled: s.recipeBusy }),
      "JSON list of strings, for example [\"-S\", \"/usr/bin/dpkg\"]."))
    items.push(titled("recipe-cwd-field", "Working directory", field("recipe-cwd", "Working directory", ed.recipeCwd, { disabled: s.recipeBusy }),
      "An existing absolute directory."))
    items.push(ui.row({ key: "recipe-newline-row", gap: 8, align: "center" }, [
      body("Append a newline to stdin (for sudo -S)", "recipe-newline-label", { color: TONE.muted, grow: 1, minW: 0, wrap: true }),
      ui.switch({ key: "recipe-newline", label: "Append a newline to stdin (for sudo -S)", checked: !!s.recipeNewline, disabled: s.recipeBusy,
        onChange: function (ev) { state.setRecipeNewline(!!(ev && ev.checked)) } }),
    ]))
  } else {
    const fields = [
      ["owner", "GitHub owner", ed.recipeOwner],
      ["repository", "Repository", ed.recipeRepository],
      ["workflow", "Workflow", ed.recipeWorkflow],
      ["ref", "Git ref", ed.recipeRef],
    ]
    fields.forEach(function (entry) {
      const key = entry[0], labelText = entry[1], editor = entry[2]
      items.push(titled("recipe-" + key + "-field", labelText, field("recipe-" + key, labelText, editor, { disabled: s.recipeBusy })))
    })
  }
  items.push(titled("recipe-credential-field", "Bound credential", ui.select({
    key: "recipe-credential", label: "Bound credential", value: s.recipeCredential || undefined, disabled: s.recipeBusy,
    options: credentials.map(function (item) { return { value: item.id, label: item.variable } }),
    onChange: function (ev) { if (ev && typeof ev.value === "string") state.setRecipeCredential(ev.value) },
  })))
  if (s.recipeError) items.push(alertLine("recipe-error", isCommand ? "Recipe not saved. Try again if you still trust this command." : "Recipe not saved. Try again if you still trust this workflow."))
  items.push(ui.row({ key: "recipe-actions", gap: 8 }, [
    button("recipe-cancel", "Cancel", { variant: "ghost", onPress: function () { state.cancelRecipeEdit() } }),
    button("recipe-save", "Save recipe", { variant: "contrast", size: "normal", loading: s.recipeBusy, disabled: !validated || s.recipeBusy, onPress: function () { void saveRecipeFlow(state, binding) } }),
  ]))
  return ui.col({ key: "recipe-form", gap: 12, grow: 1, w: "full", maxW: 560, minW: 0 }, items)
}
async function saveRecipeFlow(state, binding) {
  const s = state.s
  const recipe = state.validateRecipeDraft(binding ? { binding: binding } : {})
  if (!recipe || s.recipeBusy) return
  const command = recipe.kind === "command"
  let ok = false
  try {
    ok = await state.services.Dialog.ConfirmAsync({
      title: binding ? "Save recipe changes?" : command ? "Trust this command recipe?" : "Trust this build recipe?",
      body: command
        ? core.commandLine(recipe) + " in " + core.visibleText(recipe.cwd) + (recipe.newline ? " (newline appended to stdin)" : "") + ". " +
          "The bound credential is written to this command's stdin and closed; it never appears in its arguments, environment or files. " +
          "The bound credential's policy applies. With Always allow, an agent can request this command without another prompt."
        : recipe.owner + "/" + recipe.repository + " · " + recipe.workflow + " · " + recipe.ref + ". " +
          "The bound credential's policy applies. With Always allow, an agent can request this workflow without another prompt.",
      confirmLabel: "Save recipe",
    }) === true
  } catch (error) { ok = false }
  if (!ok) return
  s.recipeBusy = true
  s.recipeError = false
  state.bump()
  const saved = await state.saveRecipe(recipe, s.recipeCredential)
  s.recipeBusy = false
  if (saved) {
    s.recipeEdit = undefined
    state.toast({ title: command ? "Command recipe saved" : "Build recipe saved", variant: "success" })
  } else s.recipeError = true
  state.bump()
}
function recipesView(state) {
  const s = state.s
  if (s.recipeEdit) return recipeFormView(state)
  if (s.auxError) {
    return ui.col({ key: "recipes-error", gap: 8 }, [
      alertLine("recipes-error-text", "Unable to load build recipes."),
      ui.row({ key: "recipes-error-actions", gap: 8 }, [
        button("recipes-retry", "Retry", { variant: "contrast", onPress: function () { state.retryRecipes() } }),
      ]),
    ])
  }
  if (s.recipeBindings === undefined) {
    return ui.row({ key: "recipes-loading", role: "status", label: "Loading recipes", gap: 8, align: "center", py: 16 }, [
      ui.loader({ key: "recipes-loading-loader", size: 16 }), meta("Loading recipes…", "recipes-loading-text"),
    ])
  }
  const bindings = s.recipeBindings
  const credentials = s.items || []
  const items = []
  if (!bindings.length) {
    items.push(helpers.emptyState("recipes-empty", "terminal", credentials.length ? "No build recipes saved." : "Add a secret before creating a build recipe.",
      "A recipe runs one fixed workflow or command with a bound secret, so agents never see the value."))
  } else {
    bindings.forEach(function (binding) {
      const credential = credentials.filter(function (item) { return item.id === binding.credentialId })[0]
      const rows = [
        ui.row({ key: "recipe-head", gap: 8, align: "center" }, [
          ui.icon(binding.recipe.kind === "command" ? "terminal" : "code", { key: "recipe-icon", size: 14, color: "icon-weak" }),
          title(binding.recipe.id, "recipe-title", { grow: 1, minW: 0, truncate: true }),
          iconButton("recipe-menu:" + binding.recipe.id, "outline-dots", "Actions for " + binding.recipe.id, { disabled: s.recipeBusy, onPress: function () { void openRecipeMenu(state, binding) } }),
        ]),
        meta(binding.recipe.kind === "command"
          ? core.commandLine(binding.recipe)
          : binding.recipe.owner + "/" + binding.recipe.repository + " · " + binding.recipe.workflow + " at " + binding.recipe.ref, "recipe-target", { wrap: true }),
      ]
      if (binding.recipe.kind === "command") rows.push(meta("Working directory: " + core.visibleText(binding.recipe.cwd) + (binding.recipe.newline ? " · newline appended to stdin" : ""), "recipe-cwd", { wrap: true }))
      rows.push(meta("Credential: " + (credential ? credential.variable : "Unavailable"), "recipe-credential-text"))
      items.push(ui.col({ key: "recipe:" + binding.recipe.id, gap: 2, px: 12, py: 10, minW: 0, w: "full", fill: "surface-2", border: "border-weak", borderWidth: 0.5, radius: 8 }, rows))
    })
  }
  if (s.recipeListError) items.push(alertLine("recipe-list-error", s.recipeListError))
  return ui.col({ key: "recipes", gap: 8, grow: 1, w: "full", minW: 0 }, items)
}

// ---- activity -------------------------------------------------------------------------------------------------------
function activityView(state) {
  const s = state.s
  if (s.auxError) return alertLine("activity-error", "Unable to load vault activity.")
  if (!s.activity) {
    return ui.row({ key: "activity-loading", role: "status", label: "Loading activity", gap: 8, align: "center", py: 16 }, [
      ui.loader({ key: "activity-loading-loader", size: 16 }), meta("Loading activity…", "activity-loading-text"),
    ])
  }
  if (!s.activity.length) return body("No vault activity yet.", "activity-empty", { color: TONE.muted, wrap: true })
  const rows = s.activity.map(function (entry, index) {
    const parts = [
      title((DECISION_LABEL[entry.decision] || entry.decision) + (entry.variables && entry.variables.length ? " · " + entry.variables.join(", ") : ""), "audit-head:" + index),
      meta(formatWhen(entry.at), "audit-time:" + index),
    ]
    if (entry.operation) parts.push(meta("Recipe: " + entry.operation, "audit-op:" + index))
    if (entry.agent) parts.push(meta("Agent: " + entry.agent, "audit-agent:" + index))
    if (entry.cwd) parts.push(meta("Project: " + entry.cwd, "audit-cwd:" + index))
    if (entry.exitCode !== null && entry.exitCode !== undefined) parts.push(meta("Exit code: " + entry.exitCode, "audit-exit:" + index))
    if (entry.valueVersions && entry.valueVersions.length) parts.push(meta("Credential versions: " + entry.valueVersions.join(", "), "audit-versions:" + index))
    if (entry.session) parts.push(ui.row({ key: "audit-open:" + index, gap: 8 }, [
      button("audit-chat:" + index, "Open chat", { variant: "ghost", onPress: function () { state.openAuditChat(entry.session) } }),
    ]))
    return ui.col({ key: "audit:" + index, gap: 2, py: 8 }, parts)
  })
  return ui.col({ key: "activity", gap: 0, role: "region", label: "Vault activity" }, rows)
}

// ---- settings -------------------------------------------------------------------------------------------------------
function settingsView(state) {
  const s = state.s
  const idle = s.status ? s.status.idleMinutes : 0
  const draft = s.settingsDraft
  const current = draft === undefined ? idle : draft
  const dirty = draft !== undefined && draft !== idle
  // Label and description left, control right; the row wraps under its text when the panel is narrow (a page-width
  // host settings list clipped the value column in a side panel, seen in the 2.6.5 capture).
  const settingRow = function (key, heading, text, control) {
    return ui.row({ key: key, gap: 12, py: 10, align: "center", wrap: true }, [
      ui.col({ key: key + ":text", gap: 2, grow: 1, minW: 200 }, [
        title(heading, key + ":title"),
        meta(text, key + ":desc", { wrap: true }),
      ]),
      control,
    ].filter(Boolean))
  }
  const vaultRows = [
    settingRow("auto-lock-row", "Auto-lock", "Lock the vault after this much inactivity.", ui.row({ key: "auto-lock-controls", gap: 8, align: "center" }, [
      ui.select({
        key: "auto-lock-select", label: "Auto-lock", value: String(current), disabled: s.settingsBusy,
        options: core.IDLE_OPTIONS.map(function (option) { return { value: option.value, label: option.label } }),
        onChange: function (ev) { if (ev) state.setSettingsDraft(core.idleMinutes(String(ev.value))) },
      }),
      button("save-auto-lock", s.settingsBusy ? "Saving…" : "Save", { variant: "contrast", label: "Save auto-lock", loading: s.settingsBusy, disabled: !dirty || s.settingsBusy, onPress: function () { void state.saveAutoLock() } }),
    ])),
    helpers.rule("settings-rule"),
    ui.col({ key: "data-dir-row", gap: 2, py: 10 }, [
      title("Data folder", "data-dir-title"),
      meta("Your per-user app data folder. Set OPENCODE_SECRETS_DIR to use another absolute path.", "data-dir-desc", { wrap: true }),
      ui.text("{1}", { key: "data-dir", size: 13, weight: 440, lineHeight: 18, mono: true, wrap: true, selectable: true, color: TONE.strong }, core.DATA_FOLDER),
    ]),
  ]
  const busy = s.settingsBusy
  const securityRows = [
    settingRow("change-passphrase-row", "Master passphrase", "Replace the passphrase that encrypts the vault. There is no recovery.",
      button("change-passphrase", "Change…", { variant: "neutral", label: "Change passphrase", disabled: busy, onPress: function () { state.openChangePassphrase() } })),
    helpers.rule("security-rule-1"),
    settingRow("forget-unlock-row", "Saved unlock", "Forget the unlock kept on this computer. You will enter the passphrase after the next restart.",
      button("forget-unlock", "Forget", { variant: "neutral", label: "Forget saved unlock", disabled: busy, onPress: function () { void state.forgetUnlock() } })),
    helpers.rule("security-rule-2"),
    settingRow("reset-vault-row", "Reset vault", "Delete every secret and build recipe. This cannot be undone.",
      button("reset-vault", "Reset…", { variant: "ghost", label: "Reset vault", disabled: busy, onPress: function () { void state.resetVaultFlow() } })),
  ]
  const items = [
    section("vault-settings", "Vault", [card("vault-settings-card", vaultRows)]),
    section("security-settings", "Security", [card("security-card", securityRows)]),
  ]
  if (s.settingsError) items.push(alertLine("settings-error", s.settingsError))
  return ui.col({ key: "settings-view", gap: 16, w: "full", minW: 0 }, items)
}

// ---- secret actions menu --------------------------------------------------------------------------------------------
async function deleteSecretFlow(state, item) {
  const s = state.s
  if (s.detailBusy) return
  let ok = false
  try {
    ok = await state.services.Dialog.ConfirmAsync({ title: "Delete secret?", body: "This also removes any recipes bound to this secret.", confirmLabel: "Delete secret", destructive: true }) === true
  } catch (error) { ok = false }
  if (!ok) return
  s.detailBusy = true
  state.bump()
  const removed = await state.removeSecret(item)
  s.detailBusy = false
  if (removed) { state.toast({ title: "Secret deleted", variant: "success" }); state.backFromDetail() }
  else { s.detailError = "Unable to delete secret."; state.bump() }
}
async function openSecretMenu(state, item) {
  const Menu = state.services.Menu
  if (!Menu || typeof Menu.OpenAsync !== "function") return
  let choice
  try {
    choice = await Menu.OpenAsync({ anchorKey: "secret-actions-menu", label: "Secret actions", items: [
      { id: "edit", title: "Edit details…" }, { id: "replace", title: "Replace value…" }, { id: "delete", title: "Delete secret…" },
    ] })
  } catch (error) { return }
  if (choice === "edit") state.startEditSecret(item)
  else if (choice === "replace") state.startReplace()
  else if (choice === "delete") void deleteSecretFlow(state, item)
}

// ---- panel ----------------------------------------------------------------------------------------------------------
function createPanel(state) {
  function paneTitle() {
    const s = state.s
    if (s.selected) {
      const item = (s.items || []).filter(function (entry) { return entry.id === s.selected })[0]
      return item ? item.name : "Secrets"
    }
    if (s.showRecipes) return s.recipeEdit ? (s.recipeEdit.binding ? "Edit build recipe" : "New build recipe") : "Build recipes"
    if (s.newForm && s.tab === "secrets") return "New secret"
    if (state.authenticated() && s.tab === "requests") return "Requests"
    if (state.authenticated() && s.tab === "activity") return "Vault activity"
    if (state.authenticated() && s.tab === "settings") return "Vault settings"
    return "Secrets"
  }
  function statusText() {
    const s = state.s
    const vault = s.status
    if (!vault) return ""
    if (vault.locked) return "Locked"
    if (s.selected) {
      const item = (s.items || []).filter(function (entry) { return entry.id === s.selected })[0]
      if (item) return item.variable + " · " + (POLICY_LABEL[item.policy] || item.policy)
    }
    if (s.showRecipes) return s.recipeBindings ? String(s.recipeBindings.length) + (s.recipeBindings.length === 1 ? " recipe" : " recipes") : "Unlocked"
    if (s.tab === "requests") return s.approvals && s.approvals.length ? s.approvals.length + " waiting" : "None waiting"
    return String(vault.count) + " saved"
  }
  function headerView() {
    const s = state.s
    const auth = state.authenticated()
    // Icon actions carry their name as hover help; the screen's one primary action is the only contrast button.
    const actions = []
    if (auth) {
      if (!s.error && s.tab === "secrets" && !s.newForm && !s.selected && !s.showRecipes) {
        actions.push(iconButton("open-recipes", "terminal", "Build recipes", { onPress: function () { state.setShowRecipes(true) } }))
      }
      if (!s.error && s.tab === "activity") {
        actions.push(iconButton("refresh-activity", "refresh", s.activityPending ? "Refreshing activity…" : "Refresh activity", { disabled: s.activityPending, onPress: function () { state.refreshActivity() } }))
      }
      if (s.selected) {
        const item = (s.items || []).filter(function (entry) { return entry.id === s.selected })[0]
        actions.push(iconButton("secret-actions-menu", "outline-dots", "Secret actions", { disabled: s.detailBusy || !item, onPress: function () { if (item) void openSecretMenu(state, item) } }))
      }
      actions.push(iconButton("lock-vault", "lock", "Lock vault", { onPress: function () { void state.lock() } }))
      if (!s.error && s.tab === "secrets" && !s.newForm && !s.selected && !s.showRecipes) {
        actions.push(button("new-secret", "New secret", { variant: s.approvals && s.approvals.length ? "ghost" : "contrast", size: "small", icon: "plus", onPress: function () { state.startNewSecret("") } }))
      }
      if (s.showRecipes && !s.recipeEdit && s.recipeBindings !== undefined && !s.auxError) {
        actions.push(button("new-recipe", "New recipe", { variant: "contrast", size: "small", icon: "plus", disabled: s.recipeBusy || !(s.items && s.items.length), onPress: function () { state.startNewRecipe() } }))
      }
    }
    const showBack = !!s.selected || !!s.showRecipes || (!!s.newForm && s.tab === "secrets")
    const vault = s.status
    const status = statusText()
    const open = s.selected ? (s.items || []).filter(function (entry) { return entry.id === s.selected })[0] : undefined
    const tone = vault && (vault.locked || (s.tab === "requests" && s.approvals && s.approvals.length)) ? TONE.warning : open ? (POLICY_TONE[open.policy] || TONE.faint) : TONE.success
    const metaLine = status ? ui.row({ key: "pane-status-row", gap: 6, align: "center" }, [
      helpers.dot(tone, "pane-status-dot"),
      meta(status, "pane-status", { truncate: true }),
    ]) : null
    // One header bar (Kanban's panel header): a strong title over its status, actions right, then a hairline. The
    // actions are small icons plus one labelled button, so the bar fits the narrow panel without a second row.
    return ui.col({ key: "header", gap: 0 }, [
      ui.row({ key: "title-row", gap: 8, align: "center", px: 12, py: 8 }, [
        showBack ? iconButton("back", "arrow-left", "Back to secrets", { onPress: function () { if (s.selected) state.backFromDetail(); else if (s.showRecipes) state.backFromRecipes(); else state.cancelSecretForm() } }) : null,
        ui.col({ key: "heading", gap: 2, grow: 1, minW: 0 }, [
          screen(paneTitle(), "pane-title", { truncate: true, role: "heading" }),
          metaLine,
        ].filter(Boolean)),
        actions.length ? ui.row({ key: "header-actions", gap: 4, align: "center" }, actions) : null,
      ].filter(Boolean)),
      ui.divider({ key: "header-rule" }),
    ])
  }
  function tabStrip() {
    const s = state.s
    const selection = {
      key: "tabs", label: "Vault views", value: s.tab,
      onChange: function (event) {
        const next = event && event.value
        if (next) state.setTab(next)
      },
    }
    const icons = { requests: "shield", secrets: "lock", activity: "monitor", settings: "settings-gear" }
    // Requests leads while one waits; it stays while open so a decision does not move the view.
    const count = s.approvals ? s.approvals.length : 0
    const tabs = (count || s.tab === "requests" ? [{ id: "requests", label: count ? "Requests (" + count + ")" : "Requests" }] : []).concat(TABS)
    return typeof ui.tabs === "function"
      ? ui.tabs(Object.assign({}, selection, { variant: "underline", items: tabs.map(function (t) { return { id: t.id, label: t.label } }) }))
      : ui.segmented(Object.assign({}, selection, { items: tabs.map(function (t) { return { id: t.id, label: t.label, icon: icons[t.id] } }) }))
  }
  function secretsTab(props) {
    const s = state.s
    if (s.showRecipes) return recipesView(state)
    if (s.selected) {
      const item = (s.items || []).filter(function (entry) { return entry.id === s.selected })[0]
      if (!item) return ui.row({ key: "detail-wait", gap: 8, align: "center", py: 16 }, [ui.loader({ key: "detail-wait-loader", size: 16 }), meta("Loading secret…", "detail-wait-text")])
      return detailView(state, item, props.directory)
    }
    if (s.newForm) return newSecretView(state, undefined, props.directory)
    return catalogView(state)
  }
  function bodyView(props) {
    const s = state.s
    if (s.error) {
      return ui.col({ key: "service-error", gap: 8, px: 12, py: 12 }, [
        alertLine("service-error-text", core.SERVICE_UNAVAILABLE),
        ui.row({ key: "service-error-actions", gap: 8 }, [
          button("retry-status", "Retry", { variant: "contrast", onPress: function () { void state.retryStatus() } }),
        ]),
      ])
    }
    if (!s.status) {
      return ui.row({ key: "loading-vault", role: "status", label: "Loading vault", gap: 8, align: "center", px: 12, py: 24 }, [
        ui.loader({ key: "loading-vault-loader", size: 16 }), meta("Reading vault…", "loading-vault-text"),
      ])
    }
    if (!state.authenticated()) {
      return ui.box({ key: "lock-box", px: 12, py: 16 }, [lockView(state, !s.status.initialized, s.status.retrySeconds || 0)])
    }
    const tab = s.tab
    // A secret, a form or the recipes list is a sub-screen with its own Back; the tabs belong to the top level only.
    const sub = tab === "secrets" && (!!s.selected || !!s.showRecipes || !!s.newForm)
    return ui.col({ key: "vault-body", gap: 12, pt: sub ? 12 : 4 }, [
      sub ? null : ui.box({ key: "tab-strip", px: 12 }, [tabStrip()]),
      ui.box({ key: "tab-content", px: 12, pb: 12, w: "full", minW: 0 }, [
        tab === "requests" ? requestsView(state) : tab === "secrets" ? secretsTab(props) : tab === "settings" ? settingsView(state) : activityView(state),
      ]),
    ])
  }
  function render(v, props) {
    const p = props || {}
    state.setPanelProps(p.sessionId || "", p.directory || "", p.active !== false)
    const key = [String(state.version()), p.sessionId || "", p.directory || "", p.active === false ? "0" : "1", state.editorsKey()].join("|")
    return v.Memo("secrets-panel", key, function () {
      return ui.col({ key: "secrets-panel", grow: 1, gap: 0, role: "region", label: "Secrets" }, [
        headerView(),
        ui.frame({ key: "panel-body", direction: "col", grow: 1, scrollY: true, gap: 0 }, [bodyView(p)]),
      ])
    })
  }
  return { render: render }
}

// ---- dialogs --------------------------------------------------------------------------------------------------------
function confirmSecretDialog(state, copy) {
  const s = state.s
  const ed = state.editors
  const pending = s.confirmSecret
  const pass = ed.dialogPassphrase.Text()
  const desc = copy ? "Copies to your system clipboard. Other apps and clipboard history may retain the value."
    : "Enter the master passphrase to show this value for 30 seconds."
  if (!pending || pending.kind !== (copy ? "copy" : "reveal")) {
    return ui.col({ key: "confirm-secret-missing", gap: 8, px: 16, py: 16 }, [
      meta("Nothing to confirm.", "confirm-secret-none"),
    ])
  }
  return ui.col({ key: "confirm-secret", gap: 12, px: 16, py: 16 }, [
    body(desc, "confirm-desc", { color: TONE.muted, wrap: true }),
    titled("confirm-pass-field", "Master passphrase", field("confirm-passphrase", "Master passphrase", ed.dialogPassphrase, {
      secure: true, disabled: s.dialogBusy,
      onSubmit: function () { void state.submitSecretConfirm() },
    })),
    ui.row({ key: "confirm-actions", gap: 8, justify: "end" }, [
      button("confirm-cancel", "Cancel", { variant: "ghost", onPress: function () { state.cancelSecretConfirm() } }),
      button("confirm-submit", copy ? "Copy secret" : "Reveal secret", { variant: "contrast", size: "normal", loading: s.dialogBusy, disabled: !pass || s.dialogBusy, onPress: function () { void state.submitSecretConfirm() } }),
    ]),
  ])
}
function changePassphraseDialog(state) {
  const s = state.s
  const ed = state.editors
  const oldValue = ed.changeOld.Text()
  const nextValue = ed.changeNext.Text()
  const confirmation = ed.changeConfirm.Text()
  const hints = core.passphraseState(nextValue, confirmation, true, s.changeBusy)
  const ready = !s.changeBusy && core.canChangePassphrase({ old: oldValue, next: nextValue, confirmation: confirmation })
  return ui.col({ key: "change-passphrase", gap: 12, px: 16, py: 16 }, [
    body("The new passphrase replaces the current one. There is no recovery.", "change-desc", { color: TONE.muted, wrap: true }),
    titled("change-old-field", "Current passphrase", field("change-old", "Current passphrase", ed.changeOld, { secure: true, disabled: s.changeBusy })),
    titled("change-next-field", "New passphrase", field("change-next", "New passphrase", ed.changeNext, { secure: true, disabled: s.changeBusy }), hints.hint),
    titled("change-confirm-field", "Confirm new passphrase", field("change-confirm", "Confirm new passphrase", ed.changeConfirm, {
      secure: true, disabled: s.changeBusy,
      onSubmit: function () { void state.submitChangePassphrase() },
    }), hints.match),
    s.changeFailed ? alertLine("change-failed", "Unable to change passphrase.") : null,
    ui.row({ key: "change-actions", gap: 8, justify: "end" }, [
      button("change-cancel", "Cancel", { variant: "ghost", onPress: function () { state.cancelChangePassphrase() } }),
      button("change-submit", s.changeBusy ? "Changing passphrase…" : "Change passphrase", { variant: "contrast", size: "normal", loading: s.changeBusy, disabled: !ready, onPress: function () { void state.submitChangePassphrase() } }),
    ]),
  ].filter(Boolean))
}

module.exports = { createPanel, confirmSecretDialog, changePassphraseDialog, lockView, requestsView, catalogView, newSecretView, detailView, recipesView, activityView, settingsView }
