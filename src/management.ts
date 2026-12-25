import { randomBytes } from "node:crypto"
import type { RecipeApprovals } from "./approvals"
import type { FillOutcome, FillRequests } from "./fills"
import { type Recipe, parseRecipe } from "./recipes"
import { type CredentialInput, Vault, VaultError } from "./vault"

const REVEAL_WINDOW = 60_000
const GUI_TOKEN_LIFETIME = 12 * 60 * 60 * 1000
const MAX_TOKENS = 32

export class ManagementError extends Error {
  constructor(readonly code: "UNAUTHORIZED" | "UNAVAILABLE" | "INVALID_INPUT", readonly retrySeconds?: number) {
    super(code === "UNAUTHORIZED" ? "Unlock the vault to continue." :
      code === "INVALID_INPUT" ? "Invalid vault input." : "Vault operation unavailable.")
  }
}

type GuiAuthorization = { expires: number; confirmedUntil: number; epoch: string }
type Token = { token: string }
function inputBytes(value: string) {
  if (typeof value !== "string" || value.length > 65_536 || value.includes("\0")) throw new ManagementError("INVALID_INPUT")
  return Buffer.from(value, "utf8")
}

// This layer is not authority to expose the transport to untrusted clients.
// IPC/RPC isolation and persistence checks must pass before registration.
export class VaultManagement {
  private readonly tokens = new Map<string, GuiAuthorization>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly vault: Vault, private readonly now = Date.now, private readonly approvals?: RecipeApprovals,
    private readonly fills?: FillRequests) {}

  invalidate() { this.tokens.clear(); this.approvals?.cancel(); this.fills?.cancel() }

  private serialize<T>(callback: () => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      try {
        return await callback()
      } catch (error) {
        if (error instanceof ManagementError) throw error
        if (error instanceof VaultError) {
          if (error.code === "LOCKED") { this.invalidate(); throw new ManagementError("UNAUTHORIZED") }
          if (error.code === "INVALID_INPUT") throw new ManagementError("INVALID_INPUT")
          throw new ManagementError("UNAVAILABLE", error.retrySeconds)
        }
        // Error cause and exception message are intentionally never forwarded.
        throw new ManagementError("UNAVAILABLE")
      }
    })
    this.queue = next.catch(() => undefined)
    return next
  }

  private mint() {
    const now = this.now()
    for (const [token, authorization] of this.tokens) if (authorization.expires <= now) this.tokens.delete(token)
    if (this.tokens.size >= MAX_TOKENS) this.tokens.delete(this.tokens.keys().next().value!)
    const token = randomBytes(32).toString("base64url")
    this.tokens.set(token, { expires: now + GUI_TOKEN_LIFETIME, confirmedUntil: 0, epoch: this.vault.managementEpoch() })
    return { token }
  }

  private async requireToken(token: unknown) {
    const state = await this.vault.status()
    if (state.locked) this.invalidate()
    const authorization = typeof token === "string" && /^[a-zA-Z0-9_-]{43}$/.test(token) ? this.tokens.get(token) : undefined
    if (!authorization || authorization.expires <= this.now() || authorization.epoch !== this.vault.managementEpoch()) {
      throw new ManagementError("UNAUTHORIZED")
    }
    return authorization
  }

  async status() { return this.serialize(() => this.vault.status()) }
  async activity() { return this.serialize(() => this.vault.activity()) }

  async create({ passphrase, confirmation, acknowledged }: { passphrase: string; confirmation: string; acknowledged: boolean }) {
    return this.serialize(async () => {
      await this.vault.create(passphrase, confirmation, acknowledged)
      return this.mint()
    })
  }

  async unlock({ passphrase }: { passphrase: string }) {
    return this.serialize(async () => {
      await this.vault.unlock(passphrase)
      return this.mint()
    })
  }

  async list({ token }: Token) {
    return this.serialize(async () => {
      await this.requireToken(token)
      return this.vault.list()
    })
  }

  async lock({ token }: Token) {
    return this.serialize(async () => {
      await this.requireToken(token)
      this.invalidate()
      await this.vault.lock()
    })
  }

  async reset({ token, confirmation }: Token & { confirmation: string }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      await this.vault.reset(confirmation)
      this.invalidate()
    })
  }

  async change({ token, old, next, confirmation }: Token & { old: string; next: string; confirmation: string }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      await this.vault.changePassphrase(old, next, confirmation)
      this.invalidate()
      return this.mint()
    })
  }

  async setAutoLock({ token, minutes }: Token & { minutes: 0 | 15 | 60 | 240 }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      await this.vault.setAutoLock(minutes)
    })
  }

  async add({ token, item, value }: Token & { item: CredentialInput; value: string }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      const clear = inputBytes(value)
      try { return await this.vault.add(item, clear) } finally { clear.fill(0) }
    })
  }

  async update({ token, id, item }: Token & { id: string; item: CredentialInput }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      return this.vault.update(id, item)
    })
  }

  async replace({ token, id, value }: Token & { id: string; value: string }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      const clear = inputBytes(value)
      try { return await this.vault.replace(id, clear) } finally { clear.fill(0) }
    })
  }

  async remove({ token, id }: Token & { id: string }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      await this.vault.remove(id)
    })
  }

  async reveal({ token, id, version, passphrase }: Token & { id: string; version: number; passphrase?: string }) {
    return this.serialize(async () => {
      const authorization = await this.requireToken(token)
      if (passphrase !== undefined) {
        authorization.confirmedUntil = 0
        await this.vault.verifyPassphrase(passphrase)
        authorization.confirmedUntil = this.now() + REVEAL_WINDOW
      }
      if (authorization.confirmedUntil <= this.now()) throw new ManagementError("UNAUTHORIZED")
      // Recheck after KDF; lock/expiration may have invalidated authorization.
      await this.requireToken(token)
      const clear = await this.vault.lease(id, version)
      try { return { value: clear.value.toString("utf8") } } finally { clear.release() }
    })
  }

  async recipes({ token }: Token) {
    return this.serialize(async () => {
      await this.requireToken(token)
      return this.vault.listRecipes()
    })
  }

  async setRecipe({ token, recipe, credentialId }: Token & { recipe: Recipe; credentialId: string }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      return this.vault.setRecipe(parseRecipe(recipe), credentialId)
    })
  }

  async removeRecipe({ token, id }: Token & { id: string }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      await this.vault.removeRecipe(id)
    })
  }

  async pendingApprovals({ token }: Token) {
    return this.serialize(async () => {
      await this.requireToken(token)
      return this.approvals?.list() ?? []
    })
  }

  async decideApproval({ token, id, approved }: Token & { id: string; approved: boolean }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      if (!this.approvals?.decide(id, approved)) throw new ManagementError("UNAVAILABLE")
    })
  }

  // Card 29: browser password fills. Only the unlocked panel's capability can see, claim or end a fill request.
  async pendingFills({ token }: Token) {
    return this.serialize(async () => {
      await this.requireToken(token)
      return this.fills?.list() ?? []
    })
  }

  /**
   * Claims one fill request and releases its value to the panel, which hands it to the Desktop main process for that
   * single fill. Revalidated against the vault under its lock; a second claim, a changed secret or a lock fails.
   */
  async claimFill({ token, id, remember }: Token & { id: string; remember?: boolean }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      const authorization = this.fills?.claim(id, remember === true)
      if (!authorization) throw new ManagementError("UNAVAILABLE")
      let clear: Awaited<ReturnType<Vault["leaseFill"]>>
      try { clear = await this.vault.leaseFill(authorization) }
      catch (error) { this.fills?.finish(id, "changed"); throw error }
      try { return { value: clear.value.toString("utf8"), site: authorization.site } } finally { clear.release() }
    })
  }

  async finishFill({ token, id, outcome }: Token & { id: string; outcome: FillOutcome }) {
    return this.serialize(async () => {
      await this.requireToken(token)
      // "Always on this site" takes effect only once the approved fill actually typed the password.
      const claimed = this.fills?.claimed(id)
      if (outcome === "filled" && claimed?.remember && claimed.authorization.policy === "ask") {
        await this.vault.trustSite(claimed.authorization.credentialId, claimed.authorization.site).catch(() => undefined)
      }
      if (!this.fills?.finish(id, outcome)) throw new ManagementError("UNAVAILABLE")
    })
  }
}
