import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { VaultManagement } from "./management"
import { SecretsRpc } from "./rpc"
import { Vault } from "./vault"

const passphrase = "synthetic test only"
const value = "opaque synthetic canary"
const item = { name: "Fixture", variable: "FIXTURE_TOKEN" }
const cleanup = new Map<string, Vault>()
async function fixture({ now = () => 1, initialized = true }: { now?: () => number; initialized?: boolean } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "opencode-secrets-management-test-"))
  const vault = new Vault(dir, { kdf: { N: 2 ** 16, r: 8, p: 1 } })
  cleanup.set(dir, vault)
  const app = new VaultManagement(vault, now)
  const { token } = initialized ? await app.create({ passphrase, confirmation: passphrase, acknowledged: true }) : { token: "invalid" }
  return { app, vault, token }
}
afterEach(async () => {
  for (const [dir, vault] of cleanup) { await vault.lock(); await rm(dir, { force: true, recursive: true }) }
  cleanup.clear()
})

test("only reveal and claimFill declare a value in their RPC output schema", () => {
  // claimFill (card 29) releases one approved fill's value to the panel capability, like reveal; nothing else may.
  const methods = Object.entries(SecretsRpc.methods)
  expect(methods.filter(([, method]) => JSON.stringify(method.output).includes('"value"')).map(([name]) => name).sort())
    .toEqual(["claimFill", "reveal"])
})
test("recipe and approval schemas cover the fixed command shape additively", () => {
  const setRecipe = SecretsRpc.methods.setRecipe as unknown as { input: { properties: { recipe: { anyOf: Array<{ required: string[]; properties: { kind: { const: string } } }> } } } }
  const shapes = setRecipe.input.properties.recipe.anyOf
  expect(shapes.map((shape) => shape.properties.kind.const)).toEqual(["github-actions-dispatch", "command"])
  expect(shapes[1]!.required).toEqual(expect.arrayContaining(["id", "kind", "command", "args", "cwd", "newline"]))
  const approval = SecretsRpc.methods.pendingApprovals as unknown as {
    output: { properties: { approvals: { items: { properties: { request: { properties: Record<string, unknown>; required: string[] } } } } } }
  }
  const request = approval.output.properties.approvals.items.properties.request
  expect(request.properties).toHaveProperty("args")
  expect(request.properties).toHaveProperty("newline")
  expect(request.required).not.toContain("args")
  expect(request.required).not.toContain("newline")
  expect(request.required).toEqual(expect.arrayContaining(["destination", "ref", "recipeRevision", "valueVersion"]))
})
test("status needs no token and doesn't expose the vault", async () => {
  const { app } = await fixture({ initialized: false })
  expect(await app.status()).toMatchObject({ initialized: false, locked: true, count: 0 })
})
test("activity needs no token and has no values", async () => {
  const { app } = await fixture()
  expect(await app.activity()).toEqual([])
})
test("GUI token uses 32 random bytes and privileged access needs a token", async () => {
  const { app, token } = await fixture()
  expect(Buffer.from(token, "base64url")).toHaveLength(32)
  await expect(app.list({ token: "wrong" })).rejects.toMatchObject({ code: "UNAUTHORIZED" })
  expect(await app.list({ token })).toEqual([])
})
test("every guarded mutation rejects missing and wrong token", async () => {
  const { app } = await fixture()
  for (const token of ["", "a".repeat(43)]) {
    const id = "fixture"
    for (const mutate of [() => app.lock({ token }), () => app.add({ token, item, value }),
      () => app.update({ token, id, item }), () => app.replace({ token, id, value }), () => app.remove({ token, id }),
      () => app.setAutoLock({ token, minutes: 15 }), () => app.reset({ token, confirmation: "RESET VAULT" }),
      () => app.change({ token, old: passphrase, next: passphrase, confirmation: passphrase }),
      () => app.removeRecipe({ token, id }),
      () => app.setRecipe({ token, credentialId: id,
        recipe: { id, kind: "github-actions-dispatch", owner: "fixtures", repository: "repo", workflow: "ci.yml", ref: "main" } }),
    ]) await expect(mutate()).rejects.toMatchObject({ code: "UNAUTHORIZED" })
  }
})
test("management lock invalidates old token", async () => {
  const { app, token } = await fixture()
  await app.lock({ token })
  const current = await app.unlock({ passphrase })
  expect(current.token).not.toBe(token)
  await expect(app.list({ token })).rejects.toMatchObject({ code: "UNAUTHORIZED" })
})
test("a vault lock and unlock outside the manager invalidates its token", async () => {
  const { app, token, vault } = await fixture()
  await vault.lock()
  await vault.unlock(passphrase)
  await expect(app.list({ token })).rejects.toMatchObject({ code: "UNAUTHORIZED" })
})
test("reveal requires a fresh passphrase even from a token holder", async () => {
  const { app, token } = await fixture()
  const { id } = await app.add({ token, item, value })
  await expect(app.reveal({ token, id, version: 1 })).rejects.toMatchObject({ code: "UNAUTHORIZED" })
  expect(await app.reveal({ token, id, version: 1, passphrase })).toEqual({ value })
})
test("wrong reveal passphrase is generic and counts towards cooldown", async () => {
  const { app, token } = await fixture()
  const { id } = await app.add({ token, item, value })
  for (let i = 0; i < 5; i++) {
    await expect(app.reveal({ token, id, version: 1, passphrase: "wrong" })).rejects.toThrow("Vault operation unavailable.")
  }
  expect((await app.status()).retrySeconds).toBeGreaterThan(0)
})
test("reveal confirmation window expires on the injected clock", async () => {
  let now = 1
  const { app, token } = await fixture({ now: () => now })
  const { id } = await app.add({ token, item, value })
  await app.reveal({ token, id, version: 1, passphrase })
  now = 60_000
  expect(await app.reveal({ token, id, version: 1 })).toEqual({ value })
  now = 60_001
  await expect(app.reveal({ token, id, version: 1 })).rejects.toMatchObject({ code: "UNAUTHORIZED" })
})
test("confirmation is per independent GUI token", async () => {
  const { app, token } = await fixture()
  const { id } = await app.add({ token, item, value })
  await app.reveal({ token, id, version: 1, passphrase })
  const other = await app.unlock({ passphrase })
  await expect(app.reveal({ token: other.token, id, version: 1 })).rejects.toMatchObject({ code: "UNAUTHORIZED" })
})
test("management metadata does not serialize the canary or item envelope", async () => {
  const { app, token } = await fixture()
  await app.add({ token, item, value })
  const listing = JSON.stringify(await app.list({ token }))
  expect(listing).not.toContain(value)
  expect(listing).not.toContain("ciphertext")
})
