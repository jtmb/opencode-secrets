export type BuildRecipe = Readonly<{
  id: string
  kind: "github-actions-dispatch"
  owner: string
  repository: string
  workflow: string
  ref: string
}>

export type CommandRecipe = Readonly<{
  id: string
  kind: "command"
  command: string
  args: readonly string[]
  cwd: string
  newline: boolean
}>

export type Recipe = BuildRecipe | CommandRecipe

export type RecipeOutcome = "accepted" | "not_accepted" | "unavailable" | "cancelled" | "timed_out"

const segment = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/
const refPattern = /^[A-Za-z0-9_-][A-Za-z0-9_./-]{0,254}$/
const keys = ["id", "kind", "owner", "ref", "repository", "workflow"]
const commandKeys = ["args", "command", "cwd", "id", "kind", "newline"]
const MAX_PATH = 1024
const MAX_ARGS = 32
const MAX_ARG = 512
const safeArg = /^[A-Za-z0-9_@%+=:,./\\-]+$/

// An absolute POSIX or Windows path without a NUL, CR or LF. Host-free: the Psychoscript window core calls parseRecipe.
function absolutePath(candidate: unknown): candidate is string {
  return typeof candidate === "string" && candidate.length > 0 && candidate.length <= MAX_PATH &&
    !/[\0\r\n]/.test(candidate) && /^(?:[A-Za-z]:[\\/]|[\\/])/.test(candidate)
}

/**
 * Text for an approval, with characters that draw nothing or reorder the line (controls, bidirectional marks, zero-width
 * and line separators) written as \u{...}. Without this a command or folder could read differently from what runs.
 */
export function visibleText(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`)
}

/** Display form of a fixed command and its arguments; quoted when an argument contains whitespace or punctuation. */
export function commandLine(recipe: { readonly command: string; readonly args: readonly string[] }): string {
  const parts = [recipe.command, ...recipe.args]
  return parts.map((part) => part !== "" && safeArg.test(part) ? part : visibleText(JSON.stringify(part))).join(" ")
}

// Only use records loaded from the owner-managed, authenticated vault. Validating
// the shape here does not authorize untrusted/agent-supplied recipe definitions.
export function parseRecipe(input: unknown): Recipe {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid recipe.")
  const record = input as Record<string, unknown>
  const { id, kind } = record
  const safeSegment = (candidate: unknown): candidate is string => typeof candidate === "string" && segment.test(candidate)
  if (kind === "github-actions-dispatch") {
    if (Object.keys(record).sort().join(",") !== keys.join(",")) throw new Error("Invalid build recipe.")
    const { owner, repository, workflow, ref } = record
    if (!safeSegment(id) || !safeSegment(owner) || !safeSegment(repository) || !safeSegment(workflow) ||
      typeof ref !== "string" || !refPattern.test(ref) || ref.includes("..") || ref.includes("//") ||
      ref.endsWith("/") || ref.endsWith(".") ||
      ref.split("/").some((part) => part.startsWith(".") || part.endsWith(".lock"))) throw new Error("Invalid build recipe.")
    return Object.freeze({ id, kind, owner, repository, workflow, ref })
  }
  if (kind === "command") {
    if (Object.keys(record).sort().join(",") !== commandKeys.join(",")) throw new Error("Invalid command recipe.")
    const { command, args, cwd, newline } = record
    if (!safeSegment(id) || !absolutePath(command) || !absolutePath(cwd) || typeof newline !== "boolean" ||
      !Array.isArray(args) || args.length > MAX_ARGS ||
      args.some((arg) => typeof arg !== "string" || arg.length > MAX_ARG || arg.includes("\0"))) {
      throw new Error("Invalid command recipe.")
    }
    return Object.freeze({ id, kind, command, args: Object.freeze([...args]), cwd, newline })
  }
  throw new Error("Invalid recipe.")
}

interface DispatchOptions {
  signal?: AbortSignal
  timeoutMs?: number
  transport?: typeof fetch
}

// Called only after trusted project and approval checks. The agent supplies
// neither the recipe record nor any of these options.
export async function dispatchBuild(recipe: BuildRecipe, secret: Uint8Array, opts: DispatchOptions = {}): Promise<RecipeOutcome> {
  if (opts.signal?.aborted) return "cancelled"
  const timeout = AbortSignal.timeout(Math.max(1, Math.min(opts.timeoutMs ?? 30_000, 60_000)))
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
  let headers: Headers | undefined
  try {
    const fixed = parseRecipe(recipe)
    if (fixed.kind !== "github-actions-dispatch") return "unavailable"
    const value = Buffer.from(secret.buffer, secret.byteOffset, secret.byteLength).toString("utf8")
    if (value.length < 8 || value.length > 512 || !/^[A-Za-z0-9_]+$/.test(value)) return "unavailable"
    const endpoint = new URL(`/repos/${fixed.owner}/${fixed.repository}/actions/workflows/${fixed.workflow}/dispatches`, "https://api.github.com")
    headers = new Headers({
      Authorization: `Bearer ${value}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
    })
    const response = await (opts.transport ?? fetch)(endpoint, {
      method: "POST", redirect: "error", signal, headers, body: JSON.stringify({ ref: fixed.ref }),
    })
    if (response.body) void response.body.cancel().catch(() => undefined)
    if (opts.signal?.aborted) return "cancelled"
    if (timeout.aborted) return "timed_out"
    return response.status === 204 ? "accepted" : "not_accepted"
  } catch {
    if (opts.signal?.aborted) return "cancelled"
    if (timeout.aborted) return "timed_out"
    return "unavailable"
  } finally {
    headers?.delete("Authorization")
  }
}
