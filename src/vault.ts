import { randomBytes, randomUUID } from "node:crypto"
import { lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join, posix, win32 } from "node:path"
import { decrypt, deriveKey, encrypt, generateKey, generateSalt, itemAad, readScryptParameters, SCRYPT_DEFAULT, unwrapKey, wrapKey, type Envelope, type ScryptParameters } from "./crypto"
import { projectMatches, validateVariable, type AccessPolicy } from "./policy"
import { parseRecipe, type Recipe } from "./recipes"
import { makeRedactor, type RedactionSource } from "./redact"
import { siteOrigin, validPassphrase } from "./validation"
export { siteOrigin, validPassphrase } from "./validation"

type IdleMinutes = 0 | 15 | 60 | 240
type Header = { format: 1; id: string; kdf: ScryptParameters; salt: string; key: Envelope }
type Disk = { header: Header; body: Envelope }
// `sites`: exact https origins where the value may be filled into a sign-in page's password field (card 29).
export type CredentialInput = { name: string; variable: string; description?: string; projects?: string[]; commands?: string[]; sites?: string[]; policy?: AccessPolicy }
export type Credential = Required<CredentialInput> & { id: string; valueVersion: number; createdAt: number; updatedAt: number; lastUsedAt: number | null; useCount: number }
type Stored = Credential & { value: Envelope; key: Envelope }
export type AuditEvent = {
  at: number; decision: "allowed" | "approved" | "denied" | "locked" | "out_of_scope" | "not_allowed";
  variables: string[]; exitCode: number | null; session?: string; agent?: string;
  operation?: string; cwd?: string; valueVersions?: number[];
}
export type RecipeBinding = { recipe: Recipe; credentialId: string; revision: string }
export type RecipeAuthorization = RecipeBinding & {
  variable: string; valueVersion: number; policy: "allow" | "ask"; project: string; stamp: string;
}
export type FillAuthorization = {
  credentialId: string; variable: string; valueVersion: number; policy: "allow" | "ask"; site: string; project: string; stamp: string;
}
type Body = { items: Stored[]; audit: AuditEvent[]; idleMinutes: IdleMinutes; recipes: RecipeBinding[] }
type Clock = { now(): number; schedule(callback: () => void, milliseconds: number): unknown; cancel(token: unknown): void }
const CLOCK: Clock = {
  now: Date.now,
  schedule(callback, milliseconds) {
    const timer = setTimeout(callback, milliseconds)
    timer.unref?.()
    return timer
  },
  cancel: (token) => clearTimeout(token as ReturnType<typeof setTimeout>),
}
const MAX_FILE_BYTES = 32 * 1024 * 1024
const MAX_AUDIT = 1000
const MAX_ATTEMPT_WAIT = 300_000
const EMPTY_BODY = (): Body => ({ items: [], audit: [], idleMinutes: 0, recipes: [] })
const validIdle = (n: unknown): n is IdleMinutes => n === 0 || n === 15 || n === 60 || n === 240
const wrapAad = (header: Pick<Header, "format" | "id" | "kdf" | "salt">) =>
  Buffer.from(JSON.stringify(["opencode-secrets/v1/vault-key", header.format, header.id, header.kdf, header.salt]))
const bodyAad = (header: Header) =>
  Buffer.from(JSON.stringify(["opencode-secrets/v1/vault-body", header.format, header.id, header.kdf, header.salt, header.key]))

export class VaultError extends Error {
  constructor(readonly code: "LOCKED" | "UNAVAILABLE" | "INVALID_INPUT" | "COOLDOWN" | "STORE", message: string, readonly retrySeconds?: number) {
    super(message)
    this.name = "VaultError"
  }
}
const invalid = () => new VaultError("INVALID_INPUT", "Invalid vault input.")
const storeError = () => new VaultError("STORE", "Vault storage unavailable.")
const unlockError = () => new VaultError("UNAVAILABLE", "Unable to unlock vault.")
const missing = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code === "ENOENT"

export function vaultDirectory(os: NodeJS.Platform = process.platform, env = process.env, home = homedir()): string {
  const path = os === "win32" ? win32 : posix
  const override = env.OPENCODE_SECRETS_DIR?.trim()
  if (override) {
    if (!path.isAbsolute(override)) throw storeError()
    return path.normalize(override)
  }
  const fromEnv = os === "win32" ? env.LOCALAPPDATA : os === "darwin" ? undefined : env.XDG_DATA_HOME
  const defaults = os === "win32" ? path.join(home, "AppData", "Local") : os === "darwin"
    ? path.join(home, "Library", "Application Support") : path.join(home, ".local", "share")
  return path.join(fromEnv && path.isAbsolute(fromEnv) ? fromEnv : defaults, "opencode-secrets")
}

function metadata({ value: _value, key: _key, ...item }: Stored): Credential {
  // Items saved before card 29 have no site list: they may be filled nowhere.
  return structuredClone({ ...item, sites: item.sites ?? [] })
}


function itemInput(value: CredentialInput, existing: readonly string[]): Required<CredentialInput> {
  const name = value.name?.trim()
  const description = value.description ?? ""
  const projects = value.projects ?? []
  const commands = value.commands ?? []
  const sites = value.sites ?? []
  const policy = value.policy ?? "ask"
  if (!name || name.length > 128 || typeof description !== "string" || description.length > 512 ||
      !validateVariable(value.variable, existing) || !["allow", "ask", "deny"].includes(policy) ||
      !Array.isArray(projects) || projects.length > 32 ||
      projects.some((p) => typeof p !== "string" || !isAbsolute(p) || p.includes("\0") || p.length > 1024) ||
      !Array.isArray(commands) || commands.length > 32 ||
      commands.some((c) => typeof c !== "string" || !c.trim() || c.length > 512 || /[\0\r\n]/.test(c)) ||
      !Array.isArray(sites) || sites.length > 16 || sites.some((s) => siteOrigin(s) === undefined) ||
      new Set(sites).size !== sites.length) throw invalid()
  return { name, variable: value.variable, description, policy, projects: [...projects], commands: [...commands], sites: [...sites] }
}

function envelope(id: string, version: number, vaultKey: Buffer, value: Uint8Array) {
  if (value.byteLength < 8 || value.byteLength > 64 * 1024) throw invalid()
  const dek = generateKey()
  try {
    return {
      value: encrypt(dek, value, itemAad(id, version)),
      key: wrapKey(vaultKey, dek, itemAad(id, version, "key")),
    }
  } finally {
    dek.fill(0)
  }
}

async function derive(passphrase: string, header: Pick<Header, "salt" | "kdf">): Promise<Buffer> {
  const bytes = Buffer.from(passphrase, "utf8")
  try {
    if (bytes.length > 4096) throw unlockError()
    return await deriveKey(bytes, Buffer.from(header.salt, "base64"), header.kdf)
  } finally {
    bytes.fill(0)
  }
}

async function newHeader(id: string, key: Buffer, passphrase: string, kdf: ScryptParameters): Promise<Header> {
  const header = { format: 1 as const, id, salt: generateSalt().toString("base64"), kdf }
  const kek = await derive(passphrase, header)
  try {
    return { ...header, key: wrapKey(kek, key, wrapAad(header)) }
  } finally {
    kek.fill(0)
  }
}

function encode(header: Header, body: Body, key: Buffer): string {
  const clear = Buffer.from(JSON.stringify(body))
  try {
    return JSON.stringify({ header, body: encrypt(key, clear, bodyAad(header)) } satisfies Disk)
  } finally {
    clear.fill(0)
  }
}

function decode(text: string): Disk {
  const disk = JSON.parse(text) as Disk
  const h = disk.header
  if (h.format !== 1 || !/^[a-f0-9-]{36}$/.test(h.id) ||
      !/^[A-Za-z0-9+/]{43}=$/.test(h.salt) || typeof h.key?.iv !== "string" ||
      typeof disk.body?.iv !== "string") throw unlockError()
  readScryptParameters(h.kdf)
  return disk
}

function loadBody(disk: Disk, key: Buffer): Body {
  const clear = decrypt(key, disk.body, bodyAad(disk.header))
  try {
    const body = JSON.parse(clear.toString("utf8")) as Body
    if (!Array.isArray(body.items) || !Array.isArray(body.audit) || body.audit.length > MAX_AUDIT ||
      !validIdle(body.idleMinutes) || !Array.isArray(body.recipes)) throw unlockError()
    return body
  } finally {
    clear.fill(0)
  }
}

export class Vault {
  private readonly file: string
  private readonly backup: string
  private active?: { key: Buffer; header: Header; body: Body }
  private failures: number[] = []
  private retryAt = 0
  private exponent = 0
  private authorizationStamp = randomUUID()
  private lockEpoch = randomUUID()
  private timer?: unknown
  private queue: Promise<unknown> = Promise.resolve()
  private readonly leases = new Map<Buffer, AbortController>()
  private lockedAudit: AuditEvent[] = []
  private readonly clock: Clock
  private readonly kdf: ScryptParameters

  constructor(readonly directory = vaultDirectory(), private readonly options: {
    clock?: Clock; kdf?: ScryptParameters; beforeReplace?: () => void; onLock?: () => void; observeWipedKey?: (key: Buffer) => void
  } = {}) {
    if (!isAbsolute(directory)) throw storeError()
    this.file = join(directory, "vault.json")
    this.backup = join(directory, "vault.json.bak")
    this.clock = options.clock ?? CLOCK
    this.kdf = readScryptParameters(options.kdf ?? SCRYPT_DEFAULT)
  }

  private serial<T>(callback: () => Promise<T> | T): Promise<T> {
    const next = this.queue.then(callback)
    this.queue = next.catch(() => undefined)
    return next
  }

  private async read(file: string): Promise<string | undefined> {
    try {
      const stat = await lstat(file)
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) throw storeError()
      return await readFile(file, "utf8")
    } catch (err) {
      if (missing(err)) return undefined
      throw storeError()
    }
  }

  private async write(file: string, text: string, beforeReplace?: () => void): Promise<void> {
    if (Buffer.byteLength(text) > MAX_FILE_BYTES) throw storeError()
    const temp = `${file}.${randomBytes(16).toString("hex")}.tmp`
    try {
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      const directory = await lstat(this.directory)
      if (!directory.isDirectory() || directory.isSymbolicLink() ||
        (process.platform !== "win32" && (directory.mode & 0o077) !== 0)) throw storeError()
      const fd = await open(temp, "wx", 0o600)
      try {
        await fd.writeFile(text, "utf8")
        await fd.sync()
      } finally {
        await fd.close()
      }
      beforeReplace?.()
      await rename(temp, file)
    } catch {
      throw storeError()
    } finally {
      await unlink(temp).catch(() => undefined)
    }
  }

  private async persist(body: Body, key: Buffer, header: Header, backup: "previous" | "none" = "previous") {
    if (backup === "previous") {
      const old = await this.read(this.file)
      if (old !== undefined) await this.write(this.backup, old)
    } else {
      // Don't leave a backup decryptable by the old passphrase after rewrap.
      await unlink(this.backup).catch((e) => { if (!missing(e)) throw storeError() })
    }
    await this.write(this.file, encode(header, body, key), this.options.beforeReplace)
  }

  private clearTimer() {
    if (this.timer !== undefined) {
      this.clock.cancel(this.timer)
      this.timer = undefined
    }
  }

  private touch() {
    this.clearTimer()
    const ttl = this.active?.body.idleMinutes ?? 0
    if (ttl) this.timer = this.clock.schedule(() => { void this.lock() }, ttl * 60_000)
  }

  private seal() {
    this.clearTimer()
    for (const [value, controller] of this.leases) {
      value.fill(0)
      controller.abort()
    }
    this.leases.clear()
    this.authorizationStamp = randomUUID()
    this.lockEpoch = randomUUID()
    if (!this.active) return
    const key = this.active.key
    this.active = undefined
    key.fill(0)
    this.options.observeWipedKey?.(key)
    this.options.onLock?.()
  }

  private requireActive() {
    if (!this.active) throw new VaultError("LOCKED", "Vault is locked.")
    return this.active
  }

  private cooldown() {
    const remaining = Math.max(0, Math.ceil((this.retryAt - this.clock.now()) / 1000))
    if (remaining) throw new VaultError("COOLDOWN", "Unable to unlock vault.", remaining)
  }

  private fail() {
    const now = this.clock.now()
    this.failures = [...this.failures.filter((at) => now - at < 60_000), now]
    if (this.failures.length >= 5) {
      this.retryAt = now + Math.min(MAX_ATTEMPT_WAIT, (2 ** Math.min(8, this.exponent++)) * 5000)
    }
  }

  async status() {
    return this.serial(async () => ({
      initialized: this.active !== undefined || await this.read(this.file) !== undefined,
      locked: this.active === undefined, count: this.active?.body.items.length ?? 0,
      idleMinutes: this.active?.body.idleMinutes ?? 0,
      retrySeconds: Math.max(0, Math.ceil((this.retryAt - this.clock.now()) / 1000)),
    }))
  }

  managementEpoch() { return this.lockEpoch }

  async create(passphrase: string, confirmation: string, acknowledged: boolean) {
    return this.serial(async () => {
      this.cooldown()
      if (!acknowledged || !validPassphrase(passphrase, confirmation)) throw invalid()
      if (await this.read(this.file) !== undefined || await this.read(this.backup) !== undefined) throw storeError()
      const key = generateKey()
      try {
        const header = await newHeader(randomUUID(), key, passphrase, this.kdf)
        const body = EMPTY_BODY()
        await this.persist(body, key, header)
        this.active = { key, header, body }
        this.touch()
      } catch (error) {
        key.fill(0)
        throw error
      }
    })
  }

  private async authenticate(passphrase: string) {
    this.cooldown()
    let kek: Buffer | undefined
    let key: Buffer | undefined
    try {
      const current = await this.read(this.file)
      if (current === undefined) throw unlockError()
      const disk = decode(current)
      kek = await derive(passphrase, disk.header)
      key = unwrapKey(kek, disk.header.key, wrapAad(disk.header))
      const body = loadBody(disk, key)
      this.failures = []
      this.retryAt = 0
      this.exponent = 0
      return { key, header: disk.header, body }
    } catch {
      key?.fill(0)
      this.fail()
      this.cooldown()
      throw unlockError()
    } finally {
      kek?.fill(0)
    }
  }

  async unlock(passphrase: string) {
    return this.serial(async () => {
      const next = await this.authenticate(passphrase)
      if (this.active) {
        // Re-authentication need not invalidate other authorised GUI windows.
        next.key.fill(0)
      } else {
        try {
          if (this.lockedAudit.length) {
            next.body.audit = [...next.body.audit, ...this.lockedAudit].slice(-MAX_AUDIT)
            await this.persist(next.body, next.key, next.header)
            this.lockedAudit = []
          }
          this.active = next
        } catch (error) {
          next.key.fill(0)
          throw error
        }
      }
      this.touch()
    })
  }

  async verifyPassphrase(passphrase: string) {
    return this.serial(async () => {
      const active = await this.authenticate(passphrase)
      active.key.fill(0)
    })
  }

  async lock() { return this.serial(() => this.seal()) }

  async changePassphrase(old: string, next: string, confirmation: string) {
    return this.serial(async () => {
      const active = this.requireActive()
      if (!validPassphrase(next, confirmation)) throw invalid()
      const verified = await this.authenticate(old)
      try {
        const header = await newHeader(verified.header.id, verified.key, next, this.kdf)
        await this.persist(active.body, verified.key, header, "none")
        active.header = header
        this.authorizationStamp = randomUUID()
        this.lockEpoch = randomUUID()
        this.touch()
      } finally {
        verified.key.fill(0)
      }
    })
  }

  async reset(confirmation: string) {
    return this.serial(async () => {
      this.requireActive()
      if (confirmation !== "RESET VAULT") throw invalid()
      await unlink(this.backup).catch((e) => { if (!missing(e)) throw storeError() })
      await unlink(this.file).catch((e) => { if (!missing(e)) throw storeError() })
      this.lockedAudit = []
      this.seal()
    })
  }

  private async modify<T>(change: (body: Body, key: Buffer) => T): Promise<T> {
    const active = this.requireActive()
    const draft = structuredClone(active.body)
    const result = change(draft, active.key)
    await this.persist(draft, active.key, active.header)
    active.body = draft
    this.authorizationStamp = randomUUID()
    this.touch()
    return result
  }

  async setAutoLock(minutes: IdleMinutes) {
    if (!validIdle(minutes)) throw invalid()
    return this.serial(() => this.modify((body) => { body.idleMinutes = minutes }))
  }

  async list(): Promise<Credential[]> {
    return this.serial(() => this.requireActive().body.items.map(metadata))
  }

  async add(input: CredentialInput, value: Uint8Array): Promise<Credential> {
    return this.serial(() => this.modify((body, key) => {
      const properties = itemInput(input, body.items.map((item) => item.variable))
      const id = randomUUID()
      const now = this.clock.now()
      const item = { ...properties, id, createdAt: now, updatedAt: now, lastUsedAt: null, useCount: 0,
        valueVersion: 1, ...envelope(id, 1, key, value) }
      body.items.push(item)
      return metadata(item)
    }))
  }

  async update(id: string, input: CredentialInput): Promise<Credential> {
    return this.serial(() => this.modify((body) => {
      const item = body.items.find((item) => item.id === id)
      if (!item) throw invalid()
      Object.assign(item, itemInput(input, body.items.filter((other) => id !== other.id).map((other) => other.variable)), {
        updatedAt: this.clock.now(),
      })
      return metadata(item)
    }))
  }

  async replace(id: string, value: Uint8Array): Promise<Credential> {
    return this.serial(() => this.modify((body, key) => {
      const item = body.items.find((entry) => entry.id === id)
      if (!item) throw invalid()
      const valueVersion = item.valueVersion + 1
      Object.assign(item, envelope(id, valueVersion, key, value), { valueVersion, updatedAt: this.clock.now() })
      return metadata(item)
    }))
  }

  async remove(id: string) {
    return this.serial(() => this.modify((body) => {
      const index = body.items.findIndex((item) => item.id === id)
      if (index < 0) throw invalid()
      body.items.splice(index, 1)
      body.recipes = body.recipes.filter((entry) => entry.credentialId !== id)
    }))
  }

  private leaseValue(key: Buffer, item: Stored) {
    const { id, valueVersion } = item
    const dek = unwrapKey(key, item.key, itemAad(id, valueVersion, "key"))
    try {
      const value = decrypt(dek, item.value, itemAad(id, valueVersion))
      const controller = new AbortController()
      this.leases.set(value, controller)
      return { value, signal: controller.signal, release: () => { value.fill(0); this.leases.delete(value) } }
    } finally {
      dek.fill(0)
    }
  }

  /**
   * Trusted in-process scrubber only. Returns undefined while locked or empty,
   * so the scrubber set is empty after lock. Decrypted buffers are wiped once
   * the redactor has built its patterns.
   */
  async redactor() {
    return this.serial(() => {
      const active = this.active
      if (!active?.body.items.length) return undefined
      const sources: RedactionSource[] = []
      try {
        for (const item of active.body.items) {
          const dek = unwrapKey(active.key, item.key, itemAad(item.id, item.valueVersion, "key"))
          try { sources.push({ variable: item.variable, value: decrypt(dek, item.value, itemAad(item.id, item.valueVersion)) }) }
          finally { dek.fill(0) }
        }
        return makeRedactor(sources)
      } finally {
        for (const source of sources) source.value.fill(0)
      }
    })
  }

  // Trusted in-process callers only. This is not an agent or RPC contract.
  async lease(id: string, version: number) {
    return this.serial(() => {
      const active = this.requireActive()
      const item = active.body.items.find((item) => item.id === id && item.valueVersion === version)
      if (!item) throw invalid()
      return this.leaseValue(active.key, item)
    })
  }

  async setRecipe(input: Recipe, credentialId: string): Promise<RecipeBinding> {
    return this.serial(() => this.modify((body) => {
      const recipe = parseRecipe(input)
      if (!body.items.some((item) => item.id === credentialId) ||
        (body.recipes.length >= 64 && !body.recipes.some((entry) => entry.recipe.id === recipe.id))) throw invalid()
      const binding = { recipe, credentialId, revision: randomUUID() }
      body.recipes = [...body.recipes.filter((entry) => entry.recipe.id !== recipe.id), binding]
      return structuredClone(binding)
    }))
  }

  async listRecipes() {
    return this.serial(() => structuredClone(this.requireActive().body.recipes))
  }

  async removeRecipe(id: string) {
    return this.serial(() => this.modify((body) => { body.recipes = body.recipes.filter(({ recipe }) => recipe.id !== id) }))
  }

  private resolveRecipe(id: string, project: string) {
    const active = this.requireActive()
    const binding = active.body.recipes.find((entry) => entry.recipe.id === id)
    const item = active.body.items.find((item) => item.id === binding?.credentialId)
    if (!binding || !item || item.policy === "deny" || !project ||
        (item.projects.length > 0 && !item.projects.some((root) => projectMatches(project, root)))) {
      throw new VaultError("UNAVAILABLE", "Secret unavailable.")
    }
    const authorization: RecipeAuthorization = {
      ...binding, variable: item.variable, valueVersion: item.valueVersion, policy: item.policy,
      project, stamp: this.authorizationStamp,
    }
    return { authorization, item, key: active.key }
  }

  async authorizeRecipe(id: string, project: string) {
    return this.serial(() => structuredClone(this.resolveRecipe(id, project).authorization))
  }

  // Card 29 (owner, 2026-12-17: "this should work on any site"): a password may be filled into any https site, within
  // its project scope, unless its policy is Deny. A site the owner chose "Always on this site" for (`sites`) fills
  // without asking; every other site asks the owner first, naming the exact site, whatever the secret's policy.
  private resolveFill(variable: string, site: string, project: string) {
    const active = this.requireActive()
    const item = active.body.items.find((entry) => entry.variable === variable)
    if (!item || item.policy === "deny" || !project || siteOrigin(site) === undefined ||
        (item.projects.length > 0 && !item.projects.some((root) => projectMatches(project, root)))) {
      throw new VaultError("UNAVAILABLE", "Secret unavailable.")
    }
    const authorization: FillAuthorization = {
      credentialId: item.id, variable: item.variable, valueVersion: item.valueVersion,
      policy: (item.sites ?? []).includes(site) ? "allow" : "ask", site, project, stamp: this.authorizationStamp,
    }
    return { authorization, item, key: active.key }
  }

  /** Remembers `site` as a trusted sign-in site for this credential (the owner's "Always on this site"). */
  async trustSite(credentialId: string, site: string) {
    return this.serial(() => this.modify((body) => {
      const item = body.items.find((entry) => entry.id === credentialId)
      if (!item || siteOrigin(site) === undefined) throw invalid()
      const sites = item.sites ?? []
      if (sites.includes(site)) return
      if (sites.length >= 16) throw invalid()
      item.sites = [...sites, site]
      item.updatedAt = this.clock.now()
    }))
  }

  async authorizeFill(variable: string, site: string, project: string) {
    return this.serial(() => structuredClone(this.resolveFill(variable, site, project).authorization))
  }

  /**
   * Leases the value for one approved fill after re-checking that nothing changed since the request: same credential,
   * value version, policy, site list and vault session. Trusted in-process callers only; the caller releases it.
   */
  async leaseFill(expected: FillAuthorization) {
    return this.serial(() => {
      const { authorization, key, item } = this.resolveFill(expected.variable, expected.site, expected.project)
      if (authorization.stamp !== expected.stamp || authorization.credentialId !== expected.credentialId ||
        authorization.valueVersion !== expected.valueVersion || authorization.policy !== expected.policy) {
        throw new VaultError("UNAVAILABLE", "Secret unavailable.")
      }
      return this.leaseValue(key, item)
    })
  }

  // Starts the fixed adapter while the revalidation lock is still held, but
  // doesn't hold it for network I/O. Lock can cancel the resulting lease.
  async beginRecipe<T>(expected: RecipeAuthorization, start: (recipe: Recipe, value: Buffer, signal: AbortSignal) => Promise<T>) {
    const started = await this.serial(() => {
      const { authorization, key, item } = this.resolveRecipe(expected.recipe.id, expected.project)
      if (authorization.stamp !== expected.stamp || authorization.revision !== expected.revision ||
        authorization.credentialId !== expected.credentialId || authorization.valueVersion !== expected.valueVersion ||
        authorization.policy !== expected.policy) throw new VaultError("UNAVAILABLE", "Secret unavailable.")
      const handle = this.leaseValue(key, item)
      try {
        const done = start(authorization.recipe, handle.value, handle.signal).finally(handle.release)
        return { done }
      } catch (error) {
        handle.release()
        throw error
      }
    })
    return started.done
  }

  async record(event: AuditEvent, used: readonly string[] = []) {
    return this.serial(() => {
      const entry = structuredClone(event)
      if (!this.active) {
        this.lockedAudit = [...this.lockedAudit, entry].slice(-MAX_AUDIT)
        return
      }
      return this.modify((body) => {
        body.audit = [...body.audit, entry].slice(-MAX_AUDIT)
        for (const entry of body.items) if (used.includes(entry.id)) {
          entry.lastUsedAt = event.at
          entry.useCount++
        }
      })
    })
  }

  async activity(): Promise<AuditEvent[]> {
    return this.serial(() => structuredClone(this.active?.body.audit ?? []))
  }
}
