// Card 29: browser password fills. Real vault, queue, management layer and tool.
// The canary value must never appear in a tool result, audit entry or pending-fill listing. On Desktop 2.6 the
// browser fill main-process half is withdrawn: the fill tool has no fill service and returns unavailable.
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { FillRequests } from "./fills"
import { VaultManagement } from "./management"
import { RecipeTools, type Invocation } from "./tools"
import { Vault } from "./vault"

const passphrase = "synthetic fixture only"
const CANARY = "fill_canary_value_123"
const SITE = "https://github.com"
const context = (signal = new AbortController().signal): Invocation => ({ sessionID: "ses_Fill123", agent: "build", signal })
const dirs = new Map<string, Vault>()
afterEach(async () => {
  for (const [dir, vault] of dirs) { await vault.lock(); await rm(dir, { recursive: true, force: true }) }
  dirs.clear()
})

async function fixture(options: { policy?: "ask" | "allow" | "deny"; sites?: string[]; timeoutMs?: number; noFill?: boolean } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), "opencode-secrets-fill-"))
  const project = await realpath(scratch)
  const vault = new Vault(project, { kdf: { N: 2 ** 16, r: 8, p: 1 } })
  dirs.set(scratch, vault)
  await vault.create(passphrase, passphrase, true)
  const entry = await vault.add({ name: "GitHub", variable: "GITHUB_PASSWORD", policy: options.policy ?? "ask",
    sites: options.sites ?? [] }, Buffer.from(CANARY))
  let notified = 0
  const fills = new FillRequests(() => { notified++ }, options.timeoutMs ?? 5_000)
  const management = new VaultManagement(vault, Date.now, undefined, fills)
  const { token } = await management.unlock({ passphrase })
  const tools = new RecipeTools(vault, {
    directory: async () => project,
    approve: async () => false,
    emit: async () => {},
    ...(options.noFill ? {} : { fill: (request, authorization, signal) => fills.ask(request, authorization, signal) }),
  })
  return { vault, entry, project, fills, management, token, tools, notified: () => notified }
}

/** Waits until the tool's request is queued (the tool awaits the vault first). */
async function queued(management: VaultManagement, token: string) {
  for (let i = 0; i < 100; i++) {
    const list = await management.pendingFills({ token })
    if (list.length) return list
    await Bun.sleep(5)
  }
  throw new Error("no fill was queued")
}

test("sites must be exact https origins; old items read as no sites", async () => {
  const { vault } = await fixture()
  for (const bad of ["http://github.com", "https://github.com/login", "https://*.github.com", "https://u:p@github.com", "github.com"]) {
    await expect(vault.add({ name: "Bad", variable: "BAD_SITE", sites: [bad] }, Buffer.from(CANARY))).rejects.toThrow()
  }
  await expect(vault.add({ name: "Dup", variable: "DUP_SITE", sites: [SITE, SITE] }, Buffer.from(CANARY))).rejects.toThrow()
  const plain = await vault.add({ name: "Token", variable: "PLAIN_TOKEN" }, Buffer.from(CANARY))
  expect(plain.sites).toEqual([])
})

test("Ask: the owner approves, the panel claims once and reports; the agent sees only 'filled'", async () => {
  const { tools, management, token, notified } = await fixture()
  const running = tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())
  const [pending] = await queued(management, token)
  expect(pending!.request).toMatchObject({ variable: "GITHUB_PASSWORD", site: SITE, policy: "ask", agent: "build" })
  expect(JSON.stringify(pending)).not.toContain(CANARY)
  expect(notified()).toBeGreaterThan(0)

  const claimed = await management.claimFill({ token, id: pending!.id })
  expect(claimed).toEqual({ value: CANARY, site: SITE })
  await expect(management.claimFill({ token, id: pending!.id })).rejects.toThrow()  // single use
  await management.finishFill({ token, id: pending!.id, outcome: "filled" })

  const result = await running
  expect(result).toEqual({ status: "filled" })
  expect(JSON.stringify(result)).not.toContain(CANARY)
})

test("deny needs no claim and releases nothing; other outcomes need a claim", async () => {
  const { tools, management, token } = await fixture()
  const running = tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())
  const [pending] = await queued(management, token)
  await expect(management.finishFill({ token, id: pending!.id, outcome: "filled" })).rejects.toThrow()
  await management.finishFill({ token, id: pending!.id, outcome: "denied" })
  expect((await running).status).toBe("denied")
})

test("the panel capability is required to list, claim or finish", async () => {
  const { tools, management, token } = await fixture()
  const running = tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())
  const [pending] = await queued(management, token)
  const forged = "A".repeat(43)
  await expect(management.pendingFills({ token: forged })).rejects.toThrow()
  await expect(management.claimFill({ token: forged, id: pending!.id })).rejects.toThrow()
  await expect(management.finishFill({ token: forged, id: pending!.id, outcome: "denied" })).rejects.toThrow()
  await management.finishFill({ token, id: pending!.id, outcome: "denied" })
  await running
})

test("any https site queues an Ask naming that site, even for an Always-allow secret; http and extra input never queue", async () => {
  const listed = await fixture({ policy: "allow", sites: [SITE] })
  const running = listed.tools.fill({ variable: "GITHUB_PASSWORD", site: "https://login.example.org" }, context())
  const [pending] = await queued(listed.management, listed.token)
  expect(pending!.request).toMatchObject({ site: "https://login.example.org", policy: "ask" })
  await listed.management.finishFill({ token: listed.token, id: pending!.id, outcome: "denied" })
  expect((await running).status).toBe("denied")
  expect((await listed.tools.fill({ variable: "GITHUB_PASSWORD", site: "http://github.com" }, context())).status).toBe("unavailable")
  expect((await listed.tools.fill({ variable: "GITHUB_PASSWORD", site: "https://*.github.com" }, context())).status).toBe("unavailable")
  expect((await listed.tools.fill({ variable: "GITHUB_PASSWORD", site: SITE, value: CANARY }, context())).status).toBe("unavailable")
  expect(listed.fills.list()).toEqual([])
  const denied = await fixture({ policy: "deny" })
  expect((await denied.tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())).status).toBe("unavailable")
  expect(denied.fills.list()).toEqual([])
})

test("a request nobody answers expires; a locked vault asks for unlock and queues nothing", async () => {
  const slow = await fixture({ timeoutMs: 50 })
  expect((await slow.tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())).status).toBe("expired")
  const locked = await fixture()
  await locked.vault.lock()
  expect((await locked.tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())).status).toBe("locked")
  expect(locked.fills.list()).toEqual([])
})

test("a value replaced after the request fails the claim as 'changed'", async () => {
  const { tools, management, token, vault, entry } = await fixture()
  const running = tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())
  const [pending] = await queued(management, token)
  await vault.replace(entry.id, Buffer.from("another_value_456"))
  await expect(management.claimFill({ token, id: pending!.id })).rejects.toThrow()
  expect((await running).status).toBe("changed")
})

test("the audit records the fill by alias and site use, never the value", async () => {
  const { tools, management, token, vault } = await fixture({ sites: [SITE] })
  const running = tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())
  const [pending] = await queued(management, token)
  expect(pending!.request.policy).toBe("allow")
  await management.claimFill({ token, id: pending!.id })
  await management.finishFill({ token, id: pending!.id, outcome: "filled" })
  await running
  const audit = await vault.activity()
  expect(audit.at(-1)).toMatchObject({ operation: "browser-fill", decision: "allowed", variables: ["GITHUB_PASSWORD"], exitCode: 0 })
  expect(JSON.stringify(audit)).not.toContain(CANARY)
})

test("Always on this site: trusted after an approved fill, so the next fill there does not ask", async () => {
  const { tools, management, token, vault } = await fixture()
  const first = tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())
  const [ask] = await queued(management, token)
  expect(ask!.request.policy).toBe("ask")
  await management.claimFill({ token, id: ask!.id, remember: true })
  await management.finishFill({ token, id: ask!.id, outcome: "filled" })
  expect((await first).status).toBe("filled")
  expect((await vault.list())[0]!.sites).toEqual([SITE])

  const second = tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())
  const [auto] = await queued(management, token)
  expect(auto!.request.policy).toBe("allow")
  await management.claimFill({ token, id: auto!.id })
  await management.finishFill({ token, id: auto!.id, outcome: "filled" })
  expect((await second).status).toBe("filled")
})

test("Always on this site is not saved when the fill fails in the browser; the audit still says approved", async () => {
  const { tools, management, token, vault } = await fixture()
  const run = tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())
  const [ask] = await queued(management, token)
  await management.claimFill({ token, id: ask!.id, remember: true })
  await management.finishFill({ token, id: ask!.id, outcome: "no-field" })
  expect((await run).status).toBe("no-field")
  expect((await vault.list())[0]!.sites).toEqual([])
  expect((await vault.activity()).at(-1)).toMatchObject({ operation: "browser-fill", decision: "approved", exitCode: 1 })
})

test("a Deny-policy secret is never filled, even on a trusted site", async () => {
  const { tools, fills } = await fixture({ policy: "deny", sites: [SITE] })
  expect((await tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())).status).toBe("unavailable")
  expect(fills.list()).toEqual([])
})

test("without a fill service (Desktop 2.6 withdrawal) the fill tool returns unavailable and queues nothing", async () => {
  const { tools, fills } = await fixture({ noFill: true })
  const result = await tools.fill({ variable: "GITHUB_PASSWORD", site: SITE }, context())
  expect(result).toEqual({ status: "unavailable", message: "Secret unavailable." })
  expect(fills.list()).toEqual([])
})
