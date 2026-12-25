import { afterEach, expect, test } from "bun:test"
import { mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { COMMAND_OUTPUT_LIMIT, runCommand } from "./command"
import type { CommandRecipe } from "./recipes"

const dirs: string[] = []
afterEach(async () => { while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true }) })

async function fixture(script: string, patch: Partial<CommandRecipe> = {}) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "opencode-secrets-command-")))
  dirs.push(dir)
  const file = join(dir, "fixture.mjs")
  await writeFile(file, script, "utf8")
  const recipe: CommandRecipe = {
    id: "fixed-command", kind: "command", command: process.execPath, args: [file, "fixed-arg"], cwd: dir, newline: false, ...patch,
  }
  return { dir, file, recipe }
}

const echo = [
  'import { readdirSync } from "node:fs"',
  "const chunks = []",
  "for await (const chunk of process.stdin) chunks.push(chunk)",
  'const text = Buffer.concat(chunks).toString("utf8")',
  'console.log("STDIN:" + text)',
  'console.log("ARGV:" + JSON.stringify(process.argv.slice(2)))',
  'console.log("ENV:" + (Object.values(process.env).some((v) => /cmd_canary/.test(String(v))) ? "leak" : "clean"))',
  'console.log("FILES:" + JSON.stringify(readdirSync(".").sort()))',
].join("\n")

test("stdin is the only value channel and stdout is redacted; argv, env and cwd stay clean", async () => {
  const canary = "cmd_canary_secret_12345"
  const { recipe } = await fixture(echo)
  const result = await runCommand(recipe, Buffer.from(canary))
  expect(result.status).toBe("exited")
  if (result.status !== "exited") throw new Error("expected exited")
  expect(result.exitCode).toBe(0)
  expect(result.output).toContain("STDIN:[REDACTED]")
  expect(result.output).toContain('ARGV:["fixed-arg"]')
  expect(result.output).toContain("ENV:clean")
  expect(result.output).toContain('FILES:["fixture.mjs"]')
  expect(result.output).not.toContain(canary)
  expect(result.output.split("[REDACTED]").length - 1).toBe(1)
})

test("a JSON-escaped occurrence of the value is redacted too", async () => {
  const value = 'cmd"canary\\value'
  const { recipe } = await fixture([
    "const chunks = []",
    "for await (const chunk of process.stdin) chunks.push(chunk)",
    "console.log(JSON.stringify(Buffer.concat(chunks).toString('utf8')))",
  ].join("\n"))
  const result = await runCommand(recipe, Buffer.from(value))
  expect(result.status).toBe("exited")
  if (result.status !== "exited") throw new Error("expected exited")
  expect(result.output).not.toContain(value)
  expect(result.output).not.toContain(JSON.stringify(value).slice(1, -1))
  expect(result.output).toContain("[REDACTED]")
})

test("the newline flag appends exactly one newline to stdin", async () => {
  const script = [
    "const chunks = []",
    "for await (const chunk of process.stdin) chunks.push(chunk)",
    "const text = Buffer.concat(chunks).toString('utf8')",
    'console.log("ENDS_NEWLINE:" + String(text.endsWith("\\n")))',
  ].join("\n")
  const plain = await fixture(script)
  const without = await runCommand(plain.recipe, Buffer.from("synthetic_value_1"))
  expect(without).toMatchObject({ status: "exited", exitCode: 0 })
  expect(without.status === "exited" && without.output).toContain("ENDS_NEWLINE:false")
  const { recipe } = await fixture(script, { newline: true })
  const withNewline = await runCommand(recipe, Buffer.from("synthetic_value_1"))
  expect(withNewline.status === "exited" && withNewline.output).toContain("ENDS_NEWLINE:true")
})

test("timeout kills the command and returns timed_out", async () => {
  const { recipe } = await fixture("setInterval(() => {}, 1000)")
  const started = Date.now()
  expect(await runCommand(recipe, Buffer.from("synthetic_value_1"), { timeoutMs: 100 })).toEqual({ status: "timed_out" })
  expect(Date.now() - started).toBeLessThan(5000)
})

test("active and pre-aborted cancellation return cancelled and never run a pre-aborted command", async () => {
  const hanging = await fixture("setInterval(() => {}, 1000)")
  const writes = await fixture("import { writeFileSync } from 'node:fs'; writeFileSync(new URL('./ran.txt', import.meta.url), 'x'); setInterval(() => {}, 1000)")
  expect(await runCommand(writes.recipe, Buffer.from("synthetic_value_1"), { signal: AbortSignal.abort() })).toEqual({ status: "cancelled" })
  await expect(stat(join(writes.dir, "ran.txt"))).rejects.toThrow()
  const controller = new AbortController()
  setTimeout(() => controller.abort(), 60)
  expect(await runCommand(hanging.recipe, Buffer.from("synthetic_value_1"), { signal: controller.signal })).toEqual({ status: "cancelled" })
})

test("missing executable, missing cwd, a file cwd and non-command records return unavailable", async () => {
  const { dir, recipe } = await fixture("process.exit(0)")
  expect(await runCommand({ ...recipe, command: join(dir, "missing-binary") }, Buffer.from("synthetic_value_1"))).toEqual({ status: "unavailable" })
  expect(await runCommand({ ...recipe, cwd: join(dir, "missing-dir") }, Buffer.from("synthetic_value_1"))).toEqual({ status: "unavailable" })
  expect(await runCommand({ ...recipe, cwd: join(dir, "fixture.mjs") }, Buffer.from("synthetic_value_1"))).toEqual({ status: "unavailable" })
  expect(await runCommand({ ...recipe, kind: "github-actions-dispatch" } as never, Buffer.from("synthetic_value_1"))).toEqual({ status: "unavailable" })
})

test("non-zero exit is reported as the exact exit code and output is bounded", async () => {
  const { recipe } = await fixture("process.stdout.write('x'.repeat(100000)); process.exit(3)")
  const result = await runCommand(recipe, Buffer.from("synthetic_value_1"))
  expect(result.status).toBe("exited")
  if (result.status !== "exited") throw new Error("expected exited")
  expect(result.exitCode).toBe(3)
  expect(result.output.length).toBeLessThanOrEqual(COMMAND_OUTPUT_LIMIT)
  expect(result.output.length).toBeGreaterThan(0)
})

test("a value crossing the output boundary is redacted before truncation", async () => {
  const canary = "cmd_boundary_canary_9876"
  const head = "a".repeat(COMMAND_OUTPUT_LIMIT - 6)
  const { recipe } = await fixture([
    "const chunks = []",
    "for await (const chunk of process.stdin) chunks.push(chunk)",
    `process.stdout.write(${JSON.stringify(head)} + Buffer.concat(chunks).toString('utf8') + 'tail'.repeat(1000))`,
  ].join("\n"))
  const result = await runCommand(recipe, Buffer.from(canary))
  expect(result.status).toBe("exited")
  if (result.status !== "exited") throw new Error("expected exited")
  expect(result.output).not.toContain(canary)
  expect(result.output).not.toContain(canary.slice(0, 8))
  expect(result.output.length).toBeLessThanOrEqual(COMMAND_OUTPUT_LIMIT)
})
