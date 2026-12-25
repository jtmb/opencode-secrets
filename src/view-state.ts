import { validPassphrase, validateVariable } from "./validation"

export const SERVICE_UNAVAILABLE = "Secrets service unavailable"
export const OPEN_KEYBIND = "mod+alt+shift+g"

export type VaultStatus = {
  initialized: boolean; locked: boolean; count: number; idleMinutes: 0 | 15 | 60 | 240; retrySeconds: number
}

export function readStatus(value: unknown): VaultStatus {
  if (value && typeof value === "object") {
    const { initialized, locked, count, idleMinutes, retrySeconds } = value as VaultStatus
    if (typeof initialized === "boolean" && typeof locked === "boolean" &&
        Number.isSafeInteger(count) && count >= 0 && Number.isSafeInteger(retrySeconds) && retrySeconds >= 0 &&
        [0, 15, 60, 240].includes(idleMinutes)) return { initialized, locked, count, idleMinutes, retrySeconds }
  }
  throw new Error(SERVICE_UNAVAILABLE)
}

const startupRetryDelays = [200, 400, 800, 1600, 2400, 3600]
function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) { resolve(); return }
    const timer = setTimeout(finish, ms)
    function finish() {
      clearTimeout(timer)
      signal?.removeEventListener("abort", finish)
      resolve()
    }
    signal?.addEventListener("abort", finish, { once: true })
  })
}
type StatusResult = { status: VaultStatus; error?: never } | { error: typeof SERVICE_UNAVAILABLE; status?: never }

export async function fetchStatus(
  fetch: () => Promise<unknown>,
  { startup = false, signal, isCurrent = () => true, wait = delay }:
    { startup?: boolean; signal?: AbortSignal; isCurrent?: () => boolean; wait?: typeof delay } = {},
): Promise<StatusResult> {
  const active = () => !signal?.aborted && isCurrent()
  for (let attempt = 0; active(); attempt++) {
    try { return { status: readStatus(await fetch()) } }
    catch (err) {
      // The host can serve requests before it has registered this location's
      // plugin RPC. Only retry that typed error, and only for read-only status.
      if (!startup || !err || typeof err !== "object" || !("type" in err) || err.type !== "rpc.unavailable" ||
        attempt >= startupRetryDelays.length || !active()) break
      await wait(startupRetryDelays[attempt], signal)
    }
  }
  return { error: SERVICE_UNAVAILABLE }
}

/**
 * Card 30: a window gets exactly one auto-unlock chance, and it is used up on the first initialized status it sees,
 * whether locked or not. Otherwise a window that first saw the vault unlocked would reopen it after a manual lock
 * or the idle auto-lock.
 */
export function autoUnlockStep(tried: boolean, hasToken: boolean, status: VaultStatus | undefined) {
  if (tried || !status?.initialized) return { tried, unlock: false }
  return { tried: true, unlock: !hasToken && status.locked }
}

export function credentialRequest(input?: string) {
  const variable = input?.trim() ?? ""
  return validateVariable(variable) ? variable : undefined
}

export function passphraseState(value: string, confirmation: string, acknowledged: boolean, busy: boolean) {
  const count = [...value].length
  return {
    hint: `At least 12 characters (${count}/12)`,
    match: confirmation ? (value === confirmation ? "Passphrases match." : "Passphrases do not match.") : "",
    ready: !busy && acknowledged && validPassphrase(value, confirmation),
    label: busy ? "Creating vault…" : validPassphrase(value, confirmation) ? "Create vault" : "Set a passphrase",
  }
}

export function retryLabel(seconds: number) {
  return seconds > 0 ? `Try again in ${seconds}s` : "Unlock"
}
