import { expect, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setupSecrets } from "./server"

type ToolDefinition = { input: unknown; execute: (input: unknown, context: unknown) => Promise<{ content: string }> }

// The server wires no browser-fill service on Desktop 2.6: the registered fill tool must return unavailable
// without touching the vault, and the panel's pending-fill queue must stay empty.
test("setupSecrets registers the fill tool without a fill service; it returns unavailable and queues nothing", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "opencode-secrets-setup-"))
  const keys = ["OPENCODE_SECRETS_ISOLATED_PROFILE", "OPENCODE_TEST_HOME", "OPENCODE_CONFIG_DIR", "OPENCODE_DB", "OPENCODE_SECRETS_DIR"] as const
  const saved = new Map(keys.map((key) => [key, process.env[key]]))
  let dispose: (() => Promise<unknown>) | undefined
  try {
    const root = await realpath(scratch)
    const project = join(root, "project")
    const config = join(root, "config")
    await Promise.all([mkdir(project), mkdir(config)])
    process.env.OPENCODE_SECRETS_ISOLATED_PROFILE = root
    process.env.OPENCODE_TEST_HOME = root
    process.env.OPENCODE_CONFIG_DIR = config
    process.env.OPENCODE_DB = join(root, "opencode.db")
    delete process.env.OPENCODE_SECRETS_DIR

    const tools = new Map<string, ToolDefinition>()
    const events: string[] = []
    let handlers: Record<string, (input: unknown, context: { error: (code: string, message: string) => Error }) => Promise<unknown>> = {}
    const rpcError = { error: (code: string, message: string) => new Error(`${code}: ${message}`) }
    const ctx = {
      location: { directory: project },
      rpc: {
        register: async (_schema: unknown, registered: typeof handlers) => { handlers = registered; return { dispose: async () => {} } },
        events: { emit: async (name: string) => { events.push(name) } },
      },
      session: { get: async () => ({ location: { directory: project } }) },
      tool: {
        transform: async (fn: (editor: unknown) => void) => {
          fn({
            namespace: () => undefined,
            add: (definition: ToolDefinition & { name: string }) => { tools.set(definition.name, definition) },
            hook: () => undefined,
          })
          return { dispose: async () => {} }
        },
        hook: async () => ({ dispose: async () => {} }),
      },
    }
    dispose = await setupSecrets(ctx as never)
    expect(typeof dispose).toBe("function")

    const fill = tools.get("fill")
    expect(fill).toBeDefined()
    expect(tools.has("run") && tools.has("list") && tools.has("request")).toBe(true)
    const fillContext = { sessionID: "ses_Fill123", agent: "build", signal: new AbortController().signal }
    expect(JSON.parse((await fill!.execute({ variable: "GITHUB_PASSWORD", site: "https://github.com" }, fillContext)).content))
      .toEqual({ status: "unavailable", message: "Secret unavailable." })

    const passphrase = "synthetic server fixture"
    const created = await handlers.create({ passphrase, confirmation: passphrase, acknowledged: true }, rpcError) as { token: string }
    expect(JSON.parse((await fill!.execute({ variable: "GITHUB_PASSWORD", site: "https://github.com" }, fillContext)).content))
      .toEqual({ status: "unavailable", message: "Secret unavailable." })
    expect(await handlers.pendingFills({ token: created.token }, rpcError)).toEqual({ fills: [] })
    expect(events.filter((name) => name === "fill-requested")).toEqual([])
  } finally {
    if (dispose) await dispose()
    for (const key of keys) {
      const value = saved.get(key)
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(scratch, { recursive: true, force: true })
  }
})
