import type { Plugin, Rpc } from "@opencode/plugin"
import { RecipeApprovals } from "./approvals"
import { FillRequests } from "./fills"
import { resolveProfile } from "./isolation"
import { ManagementError, VaultManagement } from "./management"
import { runCommand } from "./command"
import { dispatchBuild } from "./recipes"
import { SecretsRpc } from "./rpc"
import { BUILD_ID } from "./build-id"
import { scrubAfter, type AfterInput } from "./scrub"
import { RecipeTools } from "./tools"
import { Vault } from "./vault"

type Context = Parameters<Plugin.Plugin["setup"]>[0]
// The host loads plugin modules separately for each location, even in one
// server. Share only within that server process; never share via a file or RPC.
const storeKey = Symbol.for("opencode-secrets.isolated.stores.v1")
const processStores = globalThis as typeof globalThis & { [key: symbol]: Map<string, ReturnType<typeof createStore>> | undefined }
const stores = processStores[storeKey] ??= new Map()

function createStore(directory: string) {
  const listeners = new Set<() => void>()
  const fillListeners = new Set<() => void>()
  const approvals = new RecipeApprovals(() => { for (const listener of listeners) listener() })
  const fills = new FillRequests(() => { for (const listener of fillListeners) listener() })
  const vault = new Vault(directory, { onLock: () => management.invalidate() })
  const management = new VaultManagement(vault, Date.now, approvals, fills)
  return { vault, approvals, fills, management, listeners, fillListeners, instances: 0 }
}

const toolInput = (name?: "recipe" | "variable") => ({
  type: "object" as const, properties: name ? { [name]: { type: "string" as const, maxLength: 128 } } : {},
  required: name ? [name] : [], additionalProperties: false,
})
const fillInput = {
  type: "object" as const, additionalProperties: false, required: ["variable", "site"],
  properties: {
    variable: { type: "string" as const, maxLength: 128, description: "The secret's alias, for example GITHUB_PASSWORD." },
    site: { type: "string" as const, maxLength: 256, description: "The sign-in page's exact https origin, for example https://github.com." },
  },
}

const ok = async (result: Promise<void>) => { await result; return { ok: true as const } }

// The injected transport is a trusted, in-process test seam only. No config,
// RPC or agent argument can select an endpoint or override the adapter.
export async function setupSecrets(ctx: Context, transport?: typeof fetch) {
  const profile = await resolveProfile(ctx.location.directory)
  if (!profile) return
  let store = stores.get(profile.root)
  if (!store) { store = createStore(profile.vault); stores.set(profile.root, store) }
  const { approvals, vault, management, listeners, fillListeners } = store
  const instance = store
  instance.instances++

  const handle = <Input, Output>(fn: (input: Input) => Promise<Output>) =>
    async (input: unknown, context: { error: Rpc.ErrorFactory<typeof SecretsRpc.methods.status> }) => {
      try { return await fn(input as Input) }
      catch (err) {
        const retry = err instanceof ManagementError ? err.retrySeconds : undefined
        return context.error("unavailable", "Vault operation unavailable.", retry === undefined ? {} : { retrySeconds: retry })
      }
    }

  const registrations: Array<{ dispose(): Promise<void> }> = []
  let listener: (() => void) | undefined
  let fillListener: (() => void) | undefined
  async function dispose() {
    if (listener) listeners.delete(listener)
    if (fillListener) fillListeners.delete(fillListener)
    const results = await Promise.allSettled(registrations.reverse().map((reg) => reg.dispose()))
    if (--instance.instances === 0) {
      stores.delete(profile!.root)
      management.invalidate()
      await vault.lock()
    }
    return results
  }
  try {
    const rpc = await ctx.rpc.register(SecretsRpc, {
      status: handle(async () => ({ ...(await management.status()), build: BUILD_ID })),
      activity: handle(async () => ({ entries: await management.activity() })),
      create: handle(management.create.bind(management)),
      unlock: handle(management.unlock.bind(management)),
      lock: handle((input: Parameters<typeof management.lock>[0]) => ok(management.lock(input))),
      reset: handle((input: Parameters<typeof management.reset>[0]) => ok(management.reset(input))),
      change: handle(management.change.bind(management)),
      setAutoLock: handle((input: Parameters<typeof management.setAutoLock>[0]) => ok(management.setAutoLock(input))),
      list: handle(async (input: Parameters<typeof management.list>[0]) => ({ items: await management.list(input) })),
      add: handle(management.add.bind(management)),
      update: handle(management.update.bind(management)),
      replace: handle(management.replace.bind(management)),
      remove: handle((input: Parameters<typeof management.remove>[0]) => ok(management.remove(input))),
      reveal: handle(management.reveal.bind(management)),
      recipes: handle(async (input: Parameters<typeof management.recipes>[0]) => ({ recipes: await management.recipes(input) })),
      setRecipe: handle(management.setRecipe.bind(management)),
      removeRecipe: handle((input: Parameters<typeof management.removeRecipe>[0]) => ok(management.removeRecipe(input))),
      pendingApprovals: handle(async (input: Parameters<typeof management.pendingApprovals>[0]) =>
        ({ approvals: await management.pendingApprovals(input) })),
      decideApproval: handle((input: Parameters<typeof management.decideApproval>[0]) => ok(management.decideApproval(input))),
      pendingFills: handle(async (input: Parameters<typeof management.pendingFills>[0]) => ({ fills: await management.pendingFills(input) })),
      claimFill: handle(management.claimFill.bind(management)),
      finishFill: handle((input: Parameters<typeof management.finishFill>[0]) => ok(management.finishFill(input))),
    })
    registrations.push(rpc)
    listener = () => { void rpc.events.emit("approval-requested", {}).catch(() => undefined) }
    listeners.add(listener)
    fillListener = () => { void rpc.events.emit("fill-requested", {}).catch(() => undefined) }
    fillListeners.add(fillListener)
    const tools = new RecipeTools(vault, {
      directory: async (sessionID) => (await ctx.session.get({ sessionID: sessionID as Parameters<Context["session"]["get"]>[0]["sessionID"] })).location.directory,
      approve: (request, signal) => approvals.ask(request, signal),
      emit: (event, payload) => event === "secret-requested" && payload.variable
        ? rpc.events.emit("secret-requested", { sessionID: payload.sessionID, variable: payload.variable })
        : rpc.events.emit("unlock-requested", { sessionID: payload.sessionID }),
      adapter: (recipe, value, options) => dispatchBuild(recipe, value, { signal: options?.signal, transport }),
      command: runCommand,
    })
    registrations.push(await ctx.tool.transform((editor) => {
      editor.namespace({ name: "secrets", description: "Run owner-configured recipes without exposing credentials." })
      const options = { namespace: "secrets", codemode: true } as const
      editor.add({ name: "list", options, description: "List trusted recipes for this session.", input: toolInput(),
        execute: async (_, context) => ({ content: JSON.stringify(await tools.list(context)) }) })
      editor.add({ name: "run", options, description: "Run one owner-configured recipe by ID. No commands or credentials are accepted.", input: toolInput("recipe"),
        execute: async (input, context) => ({ content: JSON.stringify(await tools.run(input, context)) }) })
      editor.add({ name: "fill", options, description: "Unavailable on this Desktop version: browser password fills are withdrawn and this tool returns unavailable without filling anything. Copy a value from the Secrets panel instead.", input: fillInput,
        execute: async (input, context) => ({ content: JSON.stringify(await tools.fill(input, context)) }) })
      editor.add({ name: "request", options, description: "Ask the owner to add a credential by its alias, never its value.", input: toolInput("variable"),
        execute: async (input, context) => ({ content: JSON.stringify(await tools.request(input, context)) }) })
    }))
    // Global after-tool scrubber: defense in depth for accidental disclosure in
    // any tool's result or error. Inactive while the vault is locked.
    registrations.push(await ctx.tool.hook("execute.after", async (input) => {
      const redact = await vault.redactor().catch(() => undefined)
      if (redact) scrubAfter(input as AfterInput, redact)
    }))
  } catch {
    await dispose()
    return
  }
  return async () => { await dispose() }
}
