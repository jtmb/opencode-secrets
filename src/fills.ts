import { randomUUID } from "node:crypto"
import type { FillAuthorization } from "./vault"

/** What the agent learns about a fill. Never a value, a page's content or a diagnostic. */
export type FillOutcome = "filled" | "denied" | "expired" | "no-tab" | "no-field" | "ambiguous" | "changed" | "unavailable"
export const FILL_OUTCOMES: readonly FillOutcome[] = ["filled", "denied", "expired", "no-tab", "no-field", "ambiguous", "changed", "unavailable"]

export type FillRequest = Readonly<{
  sessionID: string; project: string; agent: string; variable: string; site: string; valueVersion: number; policy: "allow" | "ask"
}>
export type PendingFill = Readonly<{ id: string; request: FillRequest; expiresAt: number; claimed: boolean }>

type Entry = {
  entry: PendingFill; authorization: FillAuthorization; claimed: boolean; remember: boolean; finish(outcome: FillOutcome): void
}

// Card 29. The server owns this queue; only the unlocked panel (its in-memory capability, checked by the management
// layer) can list, claim, decline or finish a request. A request is claimed at most once: the value is released for
// one fill, then the panel reports the outcome. An unclaimed request expires; a claimed one must report in time.
export class FillRequests {
  private readonly pending = new Map<string, Entry>()

  constructor(
    private readonly notify: () => void = () => {},
    private readonly timeoutMs = 120_000,
    private readonly now = Date.now,
  ) {}

  ask(request: FillRequest, authorization: FillAuthorization, signal: AbortSignal): Promise<FillOutcome> {
    if (signal.aborted || this.pending.size >= 16) return Promise.resolve("unavailable")
    const id = randomUUID()
    return new Promise((resolve) => {
      const onAbort = () => finish("expired")
      const finish = (outcome: FillOutcome) => {
        if (!this.pending.delete(id)) return
        clearTimeout(timer)
        signal.removeEventListener("abort", onAbort)
        resolve(outcome)
        this.publish()
      }
      const timer = setTimeout(onAbort, this.timeoutMs)
      const record: Entry = {
        entry: Object.freeze({ id, request: Object.freeze({ ...request }), expiresAt: this.now() + this.timeoutMs, claimed: false }),
        authorization: Object.freeze({ ...authorization }), claimed: false, remember: false, finish,
      }
      this.pending.set(id, record)
      signal.addEventListener("abort", onAbort, { once: true })
      if (signal.aborted) onAbort()
      else this.publish()
    })
  }

  list(): PendingFill[] {
    return [...this.pending.values()].filter(({ entry }) => entry.expiresAt > this.now())
      .map(({ entry, claimed }) => ({ ...entry, claimed }))
  }

  /** Marks a live, unclaimed request as claimed and returns what to lease, or undefined. */
  claim(id: string, remember = false): FillAuthorization | undefined {
    const record = this.pending.get(id)
    if (!record || record.claimed || record.entry.expiresAt <= this.now()) return undefined
    record.claimed = true
    record.remember = remember === true
    return record.authorization
  }

  /** What a claimed request asked for, so the owner's "Always on this site" is applied only after a successful fill. */
  claimed(id: string): { authorization: FillAuthorization; remember: boolean } | undefined {
    const record = this.pending.get(id)
    return record?.claimed ? { authorization: record.authorization, remember: record.remember } : undefined
  }

  /** Ends a request with the panel's outcome; a decline needs no claim, any other outcome needs one. */
  finish(id: string, outcome: FillOutcome): boolean {
    const record = this.pending.get(id)
    if (!record || !FILL_OUTCOMES.includes(outcome) || (outcome !== "denied" && !record.claimed)) return false
    record.finish(outcome)
    return true
  }

  cancel() {
    for (const { finish } of this.pending.values()) finish("unavailable")
  }

  private publish() {
    try { this.notify() } catch { /* A missing panel cannot fill; the request expires. */ }
  }
}
