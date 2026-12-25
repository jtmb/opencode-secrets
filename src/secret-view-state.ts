import type { CredentialInput } from "./vault"
import { siteOrigin, validateVariable } from "./validation"

export const POLICIES = [{ value: "ask", label: "Ask each time" }, { value: "allow", label: "Always allow" }, { value: "deny", label: "Deny" }] as const

export function filterSecrets<T extends { name: string; variable: string; description: string }>(items: readonly T[], query: string): T[] {
  const term = query.trim().toLowerCase()
  return items.filter(({ name, variable, description }) => `${name} ${variable} ${description}`.toLowerCase().includes(term))
    .sort((a, b) => a.name.localeCompare(b.name) || a.variable.localeCompare(b.variable))
}

export function validProject(input: string) {
  return input.length <= 1024 && !input.includes("\0") && (/^\//.test(input) || /^[a-z]:[/\\]/i.test(input) || /^\\\\[^\\]+\\[^\\]+/.test(input))
}

export function validMetadata(input: CredentialInput, existing: readonly string[] = []) {
  return !!input.name.trim() && input.name.trim().length <= 128 && validateVariable(input.variable, existing) &&
    (input.description?.length ?? 0) <= 512 && (input.projects?.length ?? 0) <= 32 &&
    (input.projects ?? []).every(validProject) && POLICIES.some(({ value }) => value === input.policy) &&
    (input.sites?.length ?? 0) <= 16 && (input.sites ?? []).every((site) => siteOrigin(site) !== undefined) &&
    new Set(input.sites ?? []).size === (input.sites?.length ?? 0)
}

export function validSecretValue(value: string) {
  if (value.length > 65_536 || value.includes("\0")) return false
  let bytes = 0
  for (const char of value) {
    const point = char.codePointAt(0)!
    bytes += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4
  }
  return bytes >= 8 && bytes <= 65_536
}

export const REVEAL_MS = 30_000
export const COPIED_MS = 2_000

// A cancelled timer cannot clear a newer disclosure, even if its callback
// was already queued. No value is retained by the timer itself.
export function makeExpiry<T>(
  schedule: (callback: () => void, ms: number) => T, cancel: (handle: T) => void,
  expire: () => void, duration: number,
) {
  let current: T | undefined
  let generation = 0
  function clear() {
    ++generation
    if (current !== undefined) cancel(current)
    current = undefined
  }
  function start() {
    clear()
    const id = generation
    current = schedule(() => {
      if (generation !== id) return
      current = undefined
      ++generation
      expire()
    }, duration)
  }
  return { start, clear }
}
