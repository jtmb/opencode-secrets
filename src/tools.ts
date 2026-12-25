import { realpath } from "node:fs/promises"
import { isAbsolute } from "node:path"
import type { FillOutcome, FillRequest } from "./fills"
import { runCommand, type CommandOutcome } from "./command"
import { dispatchBuild, type RecipeOutcome } from "./recipes"
import { siteOrigin, Vault, VaultError, type AuditEvent, type FillAuthorization, type RecipeAuthorization } from "./vault"

const FILL_MESSAGES: Record<Exclude<FillOutcome, "filled">, string> = {
  denied: "The owner denied the fill in the Secrets panel.",
  expired: "Nobody approved the fill in time. Ask the owner to open the Secrets panel and try again.",
  "no-tab": "No in-app browser tab shows that site. Open its sign-in page first.",
  "no-field": "The page has no visible, enabled password field. Open the sign-in step that asks for the password.",
  ambiguous: "More than one tab or password field matches. Close the extra tabs and try again.",
  changed: "The page or the secret changed before the fill. Try again.",
  unavailable: "Secret unavailable.",
}

const recipeId = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/
const safeSession = /^ses_[a-zA-Z0-9]+$/
const agentId = /^[A-Za-z0-9 _./-]{1,128}$/
const unavailable = () => ({ status: "unavailable", message: "Secret unavailable." } as const)
const locked = () => ({ status: "locked", message: "The vault is locked. Ask the user to unlock it in the Secrets panel." } as const)

export type Invocation = Readonly<{ sessionID: string; agent: string; signal: AbortSignal }>
export type Approval = Readonly<{
  sessionID: string; project: string; agent: string; operation: string; variable: string;
  destination: string; ref: string; recipeRevision: string; valueVersion: number;
  /** Fixed command recipes also name their exact argument list and stdin newline flag. */
  args?: readonly string[]; newline?: boolean;
}>
export type RecipeRunResult = ({ status: RecipeOutcome | "locked"; message?: string } | CommandOutcome)
type ToolServices = {
  directory(sessionId: string): Promise<string | undefined>
  approve(request: Approval, signal: AbortSignal): Promise<boolean>
  emit(event: "unlock-requested" | "secret-requested", payload: { sessionID: string; variable?: string }): Promise<void>
  adapter?: typeof dispatchBuild
  /** Fixed command recipe runner; absent in most tests, wired in src/server.ts. */
  command?: typeof runCommand
  /** Queues one fill for the panel and resolves with its outcome (card 29). Absent: fills are unavailable. */
  fill?(request: FillRequest, authorization: FillAuthorization, signal: AbortSignal): Promise<FillOutcome>
  now?: () => number
}

export class RecipeTools {
  constructor(private readonly vault: Vault, private readonly services: ToolServices) {}

  private async emit(event: "unlock-requested" | "secret-requested", payload: { sessionID: string; variable?: string }) {
    if (safeSession.test(payload.sessionID)) await this.services.emit(event, payload).catch(() => undefined)
  }

  private async project(context: Invocation) {
    if (!safeSession.test(context.sessionID)) return undefined
    const directory = await this.services.directory(context.sessionID)
    if (!directory || !isAbsolute(directory)) return undefined
    return realpath(directory)
  }

  async run(input: unknown, context: Invocation): Promise<RecipeRunResult> {
    let project: string | undefined
    let snapshot: RecipeAuthorization | undefined
    let operation: string | undefined
    let decision: AuditEvent["decision"] = "denied"
    let outcome: RecipeOutcome | CommandOutcome | "locked" = "unavailable"
    let used = false
    try {
      if (!input || typeof input !== "object" || Object.keys(input).join(",") !== "recipe") return unavailable()
      const { recipe } = input as { recipe: unknown }
      if (typeof recipe !== "string" || !recipeId.test(recipe) || context.signal.aborted) return unavailable()
      if ((await this.vault.status()).locked) {
        decision = outcome = "locked"
        await this.emit("unlock-requested", { sessionID: context.sessionID })
        return locked()
      }
      project = await this.project(context)
      if (!project) return unavailable()
      snapshot = await this.vault.authorizeRecipe(recipe, project)
      operation = snapshot.recipe.id
      const fixed = snapshot.recipe
      if (snapshot.policy === "ask") {
        const request = Object.freeze(fixed.kind === "command"
          ? {
            sessionID: context.sessionID, project, agent: context.agent, operation, variable: snapshot.variable,
            destination: fixed.command, ref: fixed.cwd, args: Object.freeze([...fixed.args]), newline: fixed.newline,
            recipeRevision: snapshot.revision, valueVersion: snapshot.valueVersion,
          }
          : {
            sessionID: context.sessionID, project, agent: context.agent, operation, variable: snapshot.variable,
            destination: `${fixed.owner}/${fixed.repository}/${fixed.workflow}`, ref: fixed.ref,
            recipeRevision: snapshot.revision, valueVersion: snapshot.valueVersion,
          })
        if (!(await this.services.approve(request, context.signal))) return unavailable()
      }
      if (context.signal.aborted || await this.project(context) !== project) return unavailable()
      if (fixed.kind === "command") {
        const result: CommandOutcome = await this.vault.beginRecipe(snapshot, (record, secret, leaseSignal) => {
          if (record.kind !== "command") return Promise.resolve({ status: "unavailable" } as const)
          const signal = AbortSignal.any([context.signal, leaseSignal])
          if (signal.aborted) return Promise.resolve({ status: "cancelled" } as const)
          used = true
          return (this.services.command ?? runCommand)(record, secret, { signal })
        })
        outcome = result
        decision = snapshot.policy === "ask" ? "approved" : "allowed"
        return result
      }
      const result: RecipeOutcome = await this.vault.beginRecipe(snapshot, (record, secret, leaseSignal) => {
        if (record.kind !== "github-actions-dispatch") return Promise.resolve("unavailable" as const)
        const signal = AbortSignal.any([context.signal, leaseSignal])
        if (signal.aborted) return Promise.resolve("cancelled" as const)
        used = true
        return (this.services.adapter ?? dispatchBuild)(record, secret, { signal })
      })
      outcome = result
      decision = snapshot.policy === "ask" ? "approved" : "allowed"
      return { status: result }
    } catch (err) {
      if (err instanceof VaultError && err.code === "LOCKED") {
        decision = outcome = "locked"
        await this.emit("unlock-requested", { sessionID: context.sessionID })
        return locked()
      }
      return unavailable()
    } finally {
      // Only a fixed observation enters the audit; never the exception, the
      // raw model input, or a response from the provider.
      const exitCode = used
        ? outcome === "accepted" || (typeof outcome === "object" && outcome.status === "exited" && outcome.exitCode === 0) ? 0 : 1
        : null
      await this.vault.record({
        at: (this.services.now ?? Date.now)(), decision,
        ...(operation === undefined ? {} : { operation }),
        ...(project === undefined ? {} : { cwd: project.slice(0, 1024) }),
        ...(safeSession.test(context.sessionID) ? { session: context.sessionID } : {}),
        ...(agentId.test(context.agent) ? { agent: context.agent } : {}),
        variables: snapshot ? [snapshot.variable] : [],
        valueVersions: snapshot ? [snapshot.valueVersion] : [],
        exitCode,
      }, used && snapshot ? [snapshot.credentialId] : []).catch(() => undefined)
    }
  }

  async list(context: Invocation) {
    try {
      if ((await this.vault.status()).locked) return locked()
      const project = await this.project(context)
      if (!project) return unavailable()
      const recipes = await this.vault.listRecipes()
      const included = await Promise.all(recipes.map(async (binding) => {
        try { return (await this.vault.authorizeRecipe(binding.recipe.id, project)).recipe.id }
        catch { return undefined }
      }))
      return { status: "ready" as const, recipes: included.filter((id): id is string => id !== undefined) }
    } catch { return unavailable() }
  }

  /**
   * Card 29: fill a vault password into the password field of the in-app browser tab showing `site`. The agent names
   * only the alias and the exact https origin; the value goes vault -> unlocked panel -> Desktop main process -> page,
   * never into this tool's input, result or error. The result is a fixed status word.
   */
  async fill(input: unknown, context: Invocation): Promise<{ status: FillOutcome | "locked"; message?: string }> {
    let project: string | undefined
    let authorization: FillAuthorization | undefined
    let outcome: FillOutcome | "locked" = "unavailable"
    try {
      if (!input || typeof input !== "object" || Object.keys(input).sort().join(",") !== "site,variable") return unavailable()
      const { variable, site } = input as { variable: unknown; site: unknown }
      if (typeof variable !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(variable) || siteOrigin(site) === undefined ||
          !safeSession.test(context.sessionID) || context.signal.aborted || !this.services.fill) return unavailable()
      if ((await this.vault.status()).locked) {
        outcome = "locked"
        await this.emit("unlock-requested", { sessionID: context.sessionID })
        return locked()
      }
      project = await this.project(context)
      if (!project) return unavailable()
      authorization = await this.vault.authorizeFill(variable, site as string, project)
      const request = Object.freeze({
        sessionID: context.sessionID, project, agent: agentId.test(context.agent) ? context.agent : "agent",
        variable: authorization.variable, site: authorization.site, valueVersion: authorization.valueVersion, policy: authorization.policy,
      })
      outcome = await this.services.fill(request, authorization, context.signal)
      return outcome === "filled" ? { status: outcome } : { status: outcome, message: FILL_MESSAGES[outcome] }
    } catch (err) {
      if (err instanceof VaultError && err.code === "LOCKED") {
        outcome = "locked"
        await this.emit("unlock-requested", { sessionID: context.sessionID })
        return locked()
      }
      return unavailable()
    } finally {
      // A fixed observation only, like recipe runs: the site is recorded as the operation's destination.
      await this.vault.record({
        at: (this.services.now ?? Date.now)(),
        // An approved fill that failed in the browser is still approved; exitCode 1 records the failure (review finding 4).
        decision: outcome === "locked" ? "locked"
          : outcome === "filled" || (authorization && ["no-tab", "no-field", "ambiguous", "changed"].includes(outcome))
            ? authorization?.policy === "ask" ? "approved" : "allowed"
            : "denied",
        operation: "browser-fill",
        ...(project === undefined ? {} : { cwd: project.slice(0, 1024) }),
        ...(safeSession.test(context.sessionID) ? { session: context.sessionID } : {}),
        ...(agentId.test(context.agent) ? { agent: context.agent } : {}),
        variables: authorization ? [authorization.variable] : [],
        valueVersions: authorization ? [authorization.valueVersion] : [],
        exitCode: outcome === "filled" ? 0 : authorization ? 1 : null,
      }, outcome === "filled" && authorization ? [authorization.credentialId] : []).catch(() => undefined)
    }
  }

  async request(input: unknown, context: Invocation) {
    if (!input || typeof input !== "object" || Object.keys(input).join(",") !== "variable") return unavailable()
    const { variable } = input as { variable: unknown }
    if (typeof variable !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(variable) ||
        !safeSession.test(context.sessionID) || context.signal.aborted) return unavailable()
    await this.emit("secret-requested", { sessionID: context.sessionID, variable })
    return { status: "requested" as const }
  }
}
