import { spawn } from "node:child_process"
import { stat } from "node:fs/promises"
import { parseRecipe, type CommandRecipe } from "./recipes"

export type CommandOutcome =
  | { status: "exited"; exitCode: number; output: string }
  | { status: "cancelled" }
  | { status: "timed_out" }
  | { status: "unavailable" }

export type RunCommandOptions = {
  signal?: AbortSignal
  timeoutMs?: number
  /** Test seam only: a different spawn implementation. */
  spawn?: typeof spawn
}

export const COMMAND_TIMEOUT_MS = 300_000
export const COMMAND_MAX_TIMEOUT_MS = 600_000
export const COMMAND_OUTPUT_LIMIT = 16 * 1024
const NEWLINE = Buffer.from("\n")

function redact(text: string, value: string): string {
  if (!value) return text
  const needles = [value]
  const escaped = JSON.stringify(value).slice(1, -1)
  if (escaped && escaped !== value) needles.push(escaped)
  needles.sort((a, b) => b.length - a.length)
  let output = text
  for (const needle of needles) output = output.split(needle).join("[REDACTED]")
  return output
}

/**
 * Runs one owner-configured fixed command with the vault lease bytes on its stdin only. No shell, no environment
 * addition, no argv or file carrying the value; output is bounded and every exact occurrence of the value (or its
 * JSON-escaped form) is replaced before returning. Returns only fixed statuses or the redacted exit result.
 */
export async function runCommand(recipe: CommandRecipe, secret: Uint8Array, opts: RunCommandOptions = {}): Promise<CommandOutcome> {
  let fixed: CommandRecipe
  try {
    const parsed = parseRecipe(recipe)
    if (parsed.kind !== "command") return { status: "unavailable" }
    fixed = parsed
  } catch {
    return { status: "unavailable" }
  }
  if (opts.signal?.aborted) return { status: "cancelled" }
  try {
    const [command, cwd] = await Promise.all([stat(fixed.command), stat(fixed.cwd)])
    if (!command.isFile() || !cwd.isDirectory()) return { status: "unavailable" }
  } catch {
    return { status: "unavailable" }
  }
  if (opts.signal?.aborted) return { status: "cancelled" }
  const value = Buffer.from(secret.buffer, secret.byteOffset, secret.byteLength).toString("utf8")
  const escaped = JSON.stringify(value).slice(1, -1)
  const maxNeedle = Math.max(Buffer.byteLength(value, "utf8"), Buffer.byteLength(escaped, "utf8"))
  const rawLimit = COMMAND_OUTPUT_LIMIT + maxNeedle + 8
  const timeoutMs = Math.max(1, Math.min(opts.timeoutMs ?? COMMAND_TIMEOUT_MS, COMMAND_MAX_TIMEOUT_MS))
  const spawnProcess = opts.spawn ?? spawn
  return await new Promise<CommandOutcome>((resolve) => {
    let settled = false
    let failure: "cancelled" | "timed_out" | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const stdout: Buffer[] = []
    let bytes = 0
    const finish = (outcome: CommandOutcome) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      opts.signal?.removeEventListener("abort", onAbort)
      resolve(outcome)
    }
    let child: ReturnType<typeof spawnProcess>
    try {
      child = spawnProcess(fixed.command, [...fixed.args], {
        cwd: fixed.cwd, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: process.env,
      })
    } catch {
      resolve({ status: "unavailable" })
      return
    }
    const stop = (reason: "cancelled" | "timed_out") => {
      if (settled || failure) return
      failure = reason
      try { child.kill() } catch { /* already gone */ }
    }
    const onAbort = () => stop("cancelled")
    opts.signal?.addEventListener("abort", onAbort, { once: true })
    if (opts.signal?.aborted) onAbort()
    timer = setTimeout(() => stop("timed_out"), timeoutMs)
    const collect = (chunk: Buffer | string) => {
      if (bytes >= rawLimit) return
      const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk
      const slice = buffer.length > rawLimit - bytes ? buffer.subarray(0, rawLimit - bytes) : buffer
      stdout.push(slice)
      bytes += slice.length
    }
    child.stdout?.on("data", collect)
    child.stderr?.on("data", collect)
    child.on("error", () => finish({ status: "unavailable" }))
    child.on("close", (code) => {
      if (failure === "cancelled") return finish({ status: "cancelled" })
      if (failure === "timed_out") return finish({ status: "timed_out" })
      let output = redact(Buffer.concat(stdout).toString("utf8"), value)
      if (output.length > COMMAND_OUTPUT_LIMIT) output = output.slice(0, COMMAND_OUTPUT_LIMIT)
      finish({ status: "exited", exitCode: typeof code === "number" ? code : 1, output })
    })
    child.stdin?.on("error", () => undefined)
    const input = Buffer.from(secret.buffer, secret.byteOffset, secret.byteLength)
    child.stdin?.end(fixed.newline ? Buffer.concat([input, NEWLINE]) : input)
  })
}
