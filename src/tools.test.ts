import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RecipeTools, type Invocation } from "./tools"
import { Vault } from "./vault"
import { scrubAfter, type AfterInput } from "./scrub"
import { Error as ToolError } from "@opencode/plugin/promise/tool"

const fixturePassphrase = "synthetic fixture only"
const value = Buffer.from("fixture_credential_canary")
const recipe = { id: "build", kind: "github-actions-dispatch", owner: "fixtures", repository: "repo", workflow: "ci.yml", ref: "main" } as const
const item = { name: "Fixture", variable: "CI_TOKEN" }
const context: Invocation = { sessionID: "ses_Fixture123", agent: "build", signal: new AbortController().signal }
const dirs = new Map<string, Vault>()
async function fixture(params: Partial<ConstructorParameters<typeof RecipeTools>[1]> = {}, policy: "ask" | "deny" | "allow" = "ask") {
  const scratch = await mkdtemp(join(tmpdir(), "opencode-secrets-tools-"))
  const project = await realpath(scratch)
  const vault = new Vault(project, { kdf: { N: 2 ** 16, r: 8, p: 1 } })
  dirs.set(scratch, vault)
  await vault.create(fixturePassphrase, fixturePassphrase, true)
  const entry = await vault.add({ ...item, projects: [project], policy }, value)
  await vault.setRecipe(recipe, entry.id)
  const events: unknown[] = []
  const calls = { adapter: 0, approval: 0 }
  const tools = new RecipeTools(vault, {
    directory: async () => project,
    approve: async () => { calls.approval++; return true },
    emit: async (event, payload) => { events.push({ event, payload }) },
    adapter: async () => { calls.adapter++; return "accepted" },
    ...params,
  })
  return { vault, entry, project, tools, events, calls }
}
afterEach(async () => {
  for (const [dir, vault] of dirs) { await vault.lock(); await rm(dir, { recursive: true, force: true }) }
  dirs.clear()
})

test("raw values and extra parameters are not accepted by run", async () => {
  const { tools, calls } = await fixture()
  expect((await tools.run({ recipe: recipe.id, value: value.toString() }, context)).status).toBe("unavailable")
  expect((await tools.run({ recipe: recipe.id, args: ["extra"] }, context)).status).toBe("unavailable")
  expect(calls.adapter).toBe(0)
})
test("Ask binds approval to the exact destination, ref, project, session and version", async () => {
  let approved: unknown
  const { tools, project } = await fixture({ approve: async (request) => { approved = request; return true } })
  expect(await tools.run({ recipe: recipe.id }, context)).toEqual({ status: "accepted" })
  expect(approved).toMatchObject({ sessionID: context.sessionID, project, operation: recipe.id, variable: "CI_TOKEN",
    destination: "fixtures/repo/ci.yml", ref: "main", valueVersion: 1 })
})
test("rejected approval never calls the adapter", async () => {
  const { tools, calls } = await fixture({ approve: async () => false })
  expect((await tools.run({ recipe: recipe.id }, context)).status).toBe("unavailable")
  expect(calls.adapter).toBe(0)
})
test("Deny does not ask or dispatch", async () => {
  const { tools, calls } = await fixture({}, "deny")
  expect((await tools.run({ recipe: recipe.id }, context)).status).toBe("unavailable")
  expect(calls).toEqual({ adapter: 0, approval: 0 })
})
test("Always allow skips Ask, not scope or binding", async () => {
  const { tools, calls } = await fixture({}, "allow")
  expect(await tools.run({ recipe: recipe.id }, context)).toEqual({ status: "accepted" })
  expect(calls).toEqual({ adapter: 1, approval: 0 })
})
test("locked vault emits a notice and never dispatches", async () => {
  const { vault, tools, calls, events } = await fixture()
  await vault.lock()
  expect((await tools.run({ recipe: recipe.id }, context)).status).toBe("locked")
  expect(calls.adapter).toBe(0)
  expect(events).toEqual([{ event: "unlock-requested", payload: { sessionID: context.sessionID } }])
})
test("scope mismatch refuses before Ask or dispatch", async () => {
  let path: string | undefined
  const { project, tools, calls } = await fixture({ directory: async () => path })
  path = join(project, "..")
  expect((await tools.run({ recipe: recipe.id }, context)).status).toBe("unavailable")
  expect(calls).toEqual({ adapter: 0, approval: 0 })
})
test("does not use a relative directory or absent session", async () => {
  const { tools, calls } = await fixture({ directory: async () => "." })
  expect((await tools.run({ recipe: recipe.id }, context)).status).toBe("unavailable")
  expect((await tools.run({ recipe: recipe.id }, { ...context, sessionID: "invalid" })).status).toBe("unavailable")
  expect(calls.adapter).toBe(0)
})
test("re-checks session location after initial permission", async () => {
  let nextPath = ""
  const { project, tools, calls } = await fixture({
    directory: async () => nextPath,
    approve: async () => { nextPath = join(nextPath, "child"); return true },
  })
  nextPath = project
  await mkdir(join(project, "child"))
  expect((await tools.run({ recipe: recipe.id }, context)).status).toBe("unavailable")
  expect(calls.adapter).toBe(0)
})
test("replaces pending capability when the owner edits a recipe", async () => {
  let update: () => Promise<unknown> = async () => {}
  const { vault, tools, calls, entry } = await fixture({ approve: async () => { await update(); return true } })
  update = () => vault.setRecipe({ ...recipe, ref: "different" }, entry.id)
  expect((await tools.run({ recipe: recipe.id }, context)).status).toBe("unavailable")
  expect(calls.adapter).toBe(0)
})
test("audit records only bounded use metadata", async () => {
  const { tools, vault } = await fixture()
  await tools.run({ recipe: recipe.id }, context)
  const entries = await vault.activity()
  expect(entries).toHaveLength(1)
  expect(entries[0]).toMatchObject({ decision: "approved", variables: ["CI_TOKEN"], exitCode: 0, operation: recipe.id, valueVersions: [1] })
  expect(JSON.stringify(entries)).not.toContain(value.toString())
})
test("provider failure cannot expose a raw value through an error or audit", async () => {
  const { tools, vault } = await fixture({ adapter: async () => { throw new Error(value.toString()) } })
  const result = await tools.run({ recipe: recipe.id }, context)
  expect(result.status).toBe("unavailable")
  expect(JSON.stringify([result, await vault.activity()])).not.toContain(value.toString())
})
test("list returns recipe names alone and hides all names while locked", async () => {
  const { vault, tools } = await fixture()
  expect(await tools.list(context)).toEqual({ status: "ready", recipes: [recipe.id] })
  await vault.lock()
  expect(await tools.list(context)).not.toHaveProperty("recipes")
})
test("request sends only validated alias and session metadata", async () => {
  const { tools, events } = await fixture()
  expect(await tools.request({ variable: "NPM_TOKEN" }, context)).toEqual({ status: "requested" })
  expect(events).toEqual([{ event: "secret-requested", payload: { sessionID: context.sessionID, variable: "NPM_TOKEN" } }])
})
test("request refuses unknown fields and malformed aliases", async () => {
  const { tools, events } = await fixture()
  expect((await tools.request({ variable: "token", value: value.toString() }, context)).status).toBe("unavailable")
  expect((await tools.request({ variable: "not valid" }, context)).status).toBe("unavailable")
  expect(events).toEqual([])
})
test("cancelled tool cannot dispatch", async () => {
  const { tools, calls } = await fixture()
  await tools.run({ recipe: recipe.id }, { ...context, signal: AbortSignal.abort() })
  expect(calls.adapter).toBe(0)
})

const commandRecipe = {
  id: "fixed-command", kind: "command", command: "/usr/bin/sudo",
  args: ["-S", "/usr/bin/dpkg", "-i", "/tmp/update.deb"], cwd: "/srv/updates", newline: true,
} as const
const commandOutput = { status: "exited", exitCode: 0, output: "ok" } as const

test("command recipe Ask binds the exact command, args, cwd and newline and returns the fixed result", async () => {
  let approved: unknown
  let commandCalls = 0
  const { vault, entry, tools, project } = await fixture({
    approve: async (request) => { approved = request; return true },
    command: async () => { commandCalls++; return commandOutput },
  })
  await vault.setRecipe(commandRecipe, entry.id)
  expect(await tools.run({ recipe: commandRecipe.id }, context)).toEqual(commandOutput)
  expect(approved).toMatchObject({
    sessionID: context.sessionID, project, operation: commandRecipe.id, variable: "CI_TOKEN",
    destination: commandRecipe.command, ref: commandRecipe.cwd, args: [...commandRecipe.args], newline: true, valueVersion: 1,
  })
  expect(commandCalls).toBe(1)
  expect(JSON.stringify(await vault.activity())).not.toContain(value.toString())
})

test("command recipe refuses denied, Deny-policy, out-of-scope, locked and cancelled runs without executing", async () => {
  let calls = 0
  const stub = async () => { calls++; return commandOutput }
  const denied = await fixture({ approve: async () => false, command: stub })
  await denied.vault.setRecipe(commandRecipe, denied.entry.id)
  expect((await denied.tools.run({ recipe: commandRecipe.id }, context)).status).toBe("unavailable")
  const denyPolicy = await fixture({ command: stub }, "deny")
  await denyPolicy.vault.setRecipe(commandRecipe, denyPolicy.entry.id)
  expect((await denyPolicy.tools.run({ recipe: commandRecipe.id }, context)).status).toBe("unavailable")
  const scopeProject = await fixture({ command: stub })
  const parent = join(scopeProject.project, "..")
  const outOfScope = await fixture({ command: stub, directory: async () => parent })
  await outOfScope.vault.setRecipe(commandRecipe, outOfScope.entry.id)
  expect((await outOfScope.tools.run({ recipe: commandRecipe.id }, context)).status).toBe("unavailable")
  const locked = await fixture({ command: stub })
  await locked.vault.setRecipe(commandRecipe, locked.entry.id)
  await locked.vault.lock()
  expect((await locked.tools.run({ recipe: commandRecipe.id }, context)).status).toBe("locked")
  const cancelled = await fixture({ command: stub })
  await cancelled.vault.setRecipe(commandRecipe, cancelled.entry.id)
  expect((await cancelled.tools.run({ recipe: commandRecipe.id }, { ...context, signal: AbortSignal.abort() })).status).toBe("unavailable")
  expect(calls).toBe(0)
})

test("command recipe Always allow skips Ask and still rechecks the binding after approval", async () => {
  let calls = 0
  const allowed = await fixture({ command: async () => { calls++; return commandOutput } }, "allow")
  await allowed.vault.setRecipe(commandRecipe, allowed.entry.id)
  expect(await allowed.tools.run({ recipe: commandRecipe.id }, context)).toEqual(commandOutput)
  expect(calls).toBe(1)
  const changed = await fixture({
    command: async () => { calls++; return commandOutput },
    approve: async () => { await changed.vault.setRecipe({ ...commandRecipe, args: ["-S", "changed"] }, changed.entry.id); return true },
  })
  await changed.vault.setRecipe(commandRecipe, changed.entry.id)
  expect((await changed.tools.run({ recipe: commandRecipe.id }, context)).status).toBe("unavailable")
  expect(calls).toBe(1)
  expect((await changed.tools.run({ recipe: commandRecipe.id, args: ["-S", "agent"] }, context)).status).toBe("unavailable")
})

test("command recipe redacts the real runner output and records a non-zero exit as audit exitCode 1", async () => {
  const { vault, entry, project, tools } = await fixture({
    approve: async () => true,
    adapter: async () => "unavailable",
  })
  const dir = join(project, "bin")
  await mkdir(dir)
  const script = join(dir, "echo.mjs")
  await writeFile(script, "const chunks = []; for await (const c of process.stdin) chunks.push(c); process.stdout.write(Buffer.concat(chunks).toString('utf8') + '\\n'); process.exit(2)", "utf8")
  await vault.setRecipe({ id: "echo-stdin", kind: "command", command: process.execPath, args: [script], cwd: dir, newline: false }, entry.id)
  const result = await tools.run({ recipe: "echo-stdin" }, context)
  expect(result.status).toBe("exited")
  if (result.status !== "exited") throw new Error("expected exited")
  expect(result.exitCode).toBe(2)
  expect(result.output).toContain("[REDACTED]")
  expect(result.output).not.toContain(value.toString())
  const entries = await vault.activity()
  expect(entries.at(-1)).toMatchObject({ decision: "approved", operation: "echo-stdin", variables: ["CI_TOKEN"], valueVersions: [1], exitCode: 1 })
  expect(JSON.stringify([result, entries])).not.toContain(value.toString())
})

test("command runner failure cannot expose the value through result, error or audit", async () => {
  const { vault, entry, tools } = await fixture({
    command: async () => { throw new Error(value.toString()) },
  })
  await vault.setRecipe(commandRecipe, entry.id)
  const result = await tools.run({ recipe: commandRecipe.id }, context)
  expect(result.status).toBe("unavailable")
  const entries = await vault.activity()
  expect(JSON.stringify([result, entries])).not.toContain(value.toString())
})

test("scrubber rewrites a canary in a fake read result's content, output and error.message", async () => {
  const { vault } = await fixture()
  const redact = await vault.redactor()
  expect(redact).toBeDefined()
  const raw = value.toString(), marker = "[REDACTED:CI_TOKEN]"
  const completed: AfterInput = { status: "completed", result: {
    content: [{ type: "text", text: `line ${raw}` }], output: { text: raw, nested: [Buffer.from(raw).toString("base64")] },
    metadata: { preview: raw },
  } }
  scrubAfter(completed, redact!)
  const text = JSON.stringify(completed)
  expect(text).not.toContain(raw)
  expect(text).not.toContain(Buffer.from(raw).toString("base64"))
  expect(completed).toEqual({ status: "completed", result: {
    content: [{ type: "text", text: `line ${marker}` }], output: { text: marker, nested: [marker] }, metadata: { preview: marker },
  } })
  const stringContent: AfterInput = { status: "completed", result: { content: `read: ${raw}` } }
  scrubAfter(stringContent, redact!)
  expect(stringContent).toEqual({ status: "completed", result: { content: `read: ${marker}` } })
  const failed: AfterInput = { status: "error", error: new ToolError({ message: `cannot read ${raw}`, metadata: { path: raw }, error: new Error(raw) }) }
  scrubAfter(failed, redact!)
  if (failed.status !== "error") throw new Error("expected error")
  expect(failed.error).toBeInstanceOf(ToolError)
  expect(failed.error.message).toBe(`cannot read ${marker}`)
  expect(failed.error.metadata).toEqual({ path: marker })
  expect(failed.error.error).toBeUndefined()
})
test("scrubber set is empty after lock", async () => {
  const { vault } = await fixture()
  expect(await vault.redactor()).toBeDefined()
  await vault.lock()
  expect(await vault.redactor()).toBeUndefined()
})
