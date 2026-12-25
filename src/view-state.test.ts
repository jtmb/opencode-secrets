import { expect, test } from "bun:test"
import { autoUnlockStep, credentialRequest, fetchStatus, passphraseState, readStatus, retryLabel, SERVICE_UNAVAILABLE } from "./view-state"

// Card 30 review finding 1: one auto-unlock chance per window, used up on the first initialized status.
test("auto-unlock runs once, only when the first status is locked; a later lock stays locked", () => {
  const status = (locked: boolean) => ({ initialized: true, locked, count: 1, idleMinutes: 0 as const, retrySeconds: 0 })
  // Window opened while unlocked, then the owner locks: no auto-unlock.
  let step = autoUnlockStep(false, true, status(false))
  expect(step).toEqual({ tried: true, unlock: false })
  expect(autoUnlockStep(step.tried, false, status(true)).unlock).toBe(false)
  // Window opened while locked: unlock once, never again.
  step = autoUnlockStep(false, false, status(true))
  expect(step).toEqual({ tried: true, unlock: true })
  expect(autoUnlockStep(step.tried, false, status(true)).unlock).toBe(false)
  // No status or an uninitialized vault keeps the chance for later.
  expect(autoUnlockStep(false, false, undefined)).toEqual({ tried: false, unlock: false })
  expect(autoUnlockStep(false, false, { ...status(true), initialized: false })).toEqual({ tried: false, unlock: false })
})

test("first run counts Unicode code points rather than UTF-16 units", () => {
  const value = "😀".repeat(12)
  expect(passphraseState(value, value, true, false)).toEqual({
    hint: "At least 12 characters (12/12)", match: "Passphrases match.", ready: true, label: "Create vault",
  })
  expect(passphraseState(value.slice(2), value.slice(2), true, false).ready).toBe(false)
})

test("first run rejects whitespace-only and missing acknowledgement", () => {
  expect(passphraseState(" ".repeat(12), " ".repeat(12), true, false).ready).toBe(false)
  expect(passphraseState("not-a-real-passphrase", "not-a-real-passphrase", false, false).ready).toBe(false)
})

test("mismatch and empty confirmation have distinct accessible hints", () => {
  expect(passphraseState("not-a-real-passphrase", "", true, false).match).toBe("")
  expect(passphraseState("not-a-real-passphrase", "mismatch", true, false).match).toBe("Passphrases do not match.")
})

test("creation has idle, ready and busy labels; busy is not submittable", () => {
  expect(passphraseState("", "", false, false).label).toBe("Set a passphrase")
  expect(passphraseState("not-a-real-passphrase", "not-a-real-passphrase", true, false).label).toBe("Create vault")
  const busy = passphraseState("not-a-real-passphrase", "not-a-real-passphrase", true, true)
  expect(busy.label).toBe("Creating vault…")
  expect(busy.ready).toBe(false)
})

test("retry label shows the server countdown and does not suggest a retry at zero", () => {
  expect(retryLabel(5)).toBe("Try again in 5s")
  expect(retryLabel(1)).toBe("Try again in 1s")
  expect(retryLabel(0)).toBe("Unlock")
})

test("slash prefill accepts only a validated alias, not multiple arguments or reserved names", () => {
  expect(credentialRequest(" CI_TOKEN ")).toBe("CI_TOKEN")
  for (const input of ["CI_TOKEN extra", "OPENCODE_SERVER_PASSWORD", "wrong-hyphen", "", undefined]) {
    expect(credentialRequest(input)).toBeUndefined()
  }
})

test("GUI projects only validated public status fields", () => {
  const status = { initialized: true, locked: true, count: 0, idleMinutes: 15, retrySeconds: 4 } as const
  expect(readStatus({ ...status, unexpected: "ignored" })).toEqual(status)
  expect(() => readStatus({ ...status, retrySeconds: -1 })).toThrow(SERVICE_UNAVAILABLE)
})

test("a rejected or malformed status is a generic unavailable state", async () => {
  const degraded = { error: SERVICE_UNAVAILABLE } as const
  const wait = async () => { throw new Error("non-startup errors must not retry") }
  expect(await fetchStatus(async () => { throw new Error("internal exception") }, { startup: true, wait })).toEqual(degraded)
  expect(await fetchStatus(async () => { throw { type: "rpc.invalid_input" } }, { startup: true, wait })).toEqual(degraded)
  expect(await fetchStatus(async () => ({ type: "rpc.unavailable" }), { startup: true, wait })).toEqual(degraded)
})

test("cold harness startup recovers from missing RPC registration without manual Retry", async () => {
  let calls = 0
  const status = { initialized: false, locked: true, count: 0, idleMinutes: 0, retrySeconds: 0 } as const
  const waits: number[] = []
  expect(await fetchStatus(async () => {
    if (++calls < 3) throw { type: "rpc.unavailable" }
    return status
  }, { startup: true, wait: async (ms) => { waits.push(ms) } })).toEqual({ status })
  expect(calls).toBe(3)
  expect(waits).toEqual([200, 400])
})

test("a disabled or unregistered RPC still shows unavailable after a bounded wait", async () => {
  let calls = 0
  const waits: number[] = []
  expect(await fetchStatus(async () => {
    calls++
    throw { type: "rpc.unavailable" }
  }, { startup: true, wait: async (ms) => { waits.push(ms) } })).toEqual({ error: SERVICE_UNAVAILABLE })
  expect(calls).toBe(7)
  expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(9000)
})

test("a steady-state RPC miss fails after one request with no backoff", async () => {
  let calls = 0
  expect(await fetchStatus(async () => {
    calls++
    throw { type: "rpc.unavailable" }
  }, { wait: async () => { throw new Error("steady-state status must not retry") } }))
    .toEqual({ error: SERVICE_UNAVAILABLE })
  expect(calls).toBe(1)
})

test("aborting a pending startup wait clears the timer and stops retries", async () => {
  let calls = 0
  const request = new AbortController()
  const result = fetchStatus(async () => {
    calls++
    throw { type: "rpc.unavailable" }
  }, { startup: true, signal: request.signal })
  await Promise.resolve()
  request.abort()
  const completed = await Promise.race([
    result.then(() => true),
    new Promise<boolean>((resolve) => queueMicrotask(() => queueMicrotask(() => resolve(false)))),
  ])
  expect(completed).toBe(true)
  expect(calls).toBe(1)
})
