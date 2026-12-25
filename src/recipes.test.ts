import { expect, test } from "bun:test"
import { commandLine, dispatchBuild, parseRecipe, visibleText, type BuildRecipe, type CommandRecipe } from "./recipes"

const recipe: BuildRecipe = {
  id: "build", kind: "github-actions-dispatch", owner: "fixture-owner",
  repository: "fixture-repo", workflow: "ci.yml", ref: "main",
}
const canary = "GH_synthetic_canary_only"
const key = Buffer.from(canary)
const transport = (fn: (url: URL, init: RequestInit) => Response | Promise<Response>) => fn as typeof fetch

test("validates and freezes an owner recipe", () => {
  expect(parseRecipe(recipe)).toEqual(recipe)
  expect(Object.isFrozen(parseRecipe(recipe))).toBe(true)
})
test("rejects an arbitrary URL even as an extra field", () => expect(() => parseRecipe({ ...recipe, url: "https://example.invalid" })).toThrow())
test("rejects an agent-defined workflow input", () => expect(() => parseRecipe({ ...recipe, inputs: {} })).toThrow())
test("rejects path separators and dot-segments in endpoint segments", () => {
  for (const workflow of ["a/b", "..", "%2f", "a?x=1", "a\\b"]) expect(() => parseRecipe({ ...recipe, workflow })).toThrow()
})
test("allows fixed refs with slash but rejects invalid ref syntax", () => {
  const release = parseRecipe({ ...recipe, ref: "release/v2" })
  expect(release.kind === "github-actions-dispatch" && release.ref).toBe("release/v2")
  for (const ref of ["a/../b", "a/.b", "a//b", "release/", "feature.lock"]) expect(() => parseRecipe({ ...recipe, ref })).toThrow()
})

const commandRecipe: CommandRecipe = {
  id: "fixed-command", kind: "command", command: "/usr/bin/sudo",
  args: ["-S", "/usr/bin/dpkg", "-i", "/tmp/update file.deb"], cwd: "/srv/updates", newline: true,
}

test("validates and freezes an owner fixed command recipe", () => {
  const parsed = parseRecipe(commandRecipe)
  expect(parsed).toEqual(commandRecipe)
  expect(Object.isFrozen(parsed)).toBe(true)
  expect(parsed.kind === "command" && Object.isFrozen(parsed.args)).toBe(true)
  expect(commandLine(commandRecipe)).toBe('/usr/bin/sudo -S /usr/bin/dpkg -i "/tmp/update file.deb"')
})

test("an approval writes out characters that hide or reorder text", () => {
  expect(commandLine({ command: "/bin/tool", args: ["a\u202egpj.exe", "b\u2028c", "\u200b", "\\u{202e}"] }))
    .toBe('/bin/tool "a\\u{202e}gpj.exe" "b\\u{2028}c" "\\u{200b}" "\\\\u{202e}"')
  expect(visibleText("/srv/\u2066updates\u2069")).toBe("/srv/\\u{2066}updates\\u{2069}")
  expect(visibleText("/srv/mises à jour/更新")).toBe("/srv/mises à jour/更新")
})

test("command recipe rejects relative paths, bad arguments, extra fields and wrong types", () => {
  const bad: unknown[] = [
    { ...commandRecipe, command: "sudo" },
    { ...commandRecipe, command: "" },
    { ...commandRecipe, command: "/usr/bin/sudo\0" },
    { ...commandRecipe, cwd: "relative/dir" },
    { ...commandRecipe, cwd: "" },
    { ...commandRecipe, cwd: "/tmp\ndir" },
    { ...commandRecipe, newline: "yes" },
    { ...commandRecipe, args: "not-a-list" },
    { ...commandRecipe, args: Array.from({ length: 33 }, () => "a") },
    { ...commandRecipe, args: ["a".repeat(513)] },
    { ...commandRecipe, args: ["bad\0arg"] },
    { ...commandRecipe, args: [1] },
    { ...commandRecipe, env: { TOKEN: "x" } },
    { ...commandRecipe, shell: true },
    { ...commandRecipe, id: "bad id" },
  ]
  for (const candidate of bad) expect(() => parseRecipe(candidate)).toThrow()
  expect(() => parseRecipe({ ...commandRecipe, args: Array.from({ length: 32 }, () => "a".repeat(512)) })).not.toThrow()
  expect(() => parseRecipe({ ...commandRecipe, command: "C:\\Program Files\\tool.exe", cwd: "C:/work" })).not.toThrow()
})

test("github dispatch refuses a command recipe record and dispatchBuild never runs a command", async () => {
  let attempted = false
  expect(await dispatchBuild(commandRecipe as never, key, { transport: transport(() => { attempted = true; return new Response() }) }))
    .toBe("unavailable")
  expect(attempted).toBe(false)
})
test("only the authorized request header contains the value and the outcome is fixed", async () => {
  const before = process.env.CANARY_TOKEN
  const outcome = await dispatchBuild(recipe, key, { transport: transport((url, init) => {
    expect(url.toString()).toBe("https://api.github.com/repos/fixture-owner/fixture-repo/actions/workflows/ci.yml/dispatches")
    expect(url.toString()).not.toContain(canary)
    expect(init.method).toBe("POST")
    expect(init.redirect).toBe("error")
    expect(new Headers(init.headers).get("Authorization")).toBe(`Bearer ${canary}`)
    expect(init.body).toBe('{"ref":"main"}')
    return new Response(null, { status: 204 })
  }) })
  expect(outcome).toBe("accepted")
  expect(process.env.CANARY_TOKEN).toBe(before)
})
test("clears its local request headers on exit", async () => {
  let headers: Headers | undefined
  await dispatchBuild(recipe, key, { transport: transport((_, init) => {
    headers = init.headers as Headers
    return new Response(null, { status: 204 })
  }) })
  expect(headers?.has("Authorization")).toBe(false)
})
test("does not expose a response body or response headers", async () => {
  const outcome = await dispatchBuild(recipe, key, { transport: transport(() =>
    new Response(canary, { status: 403, headers: { "x-fixture": canary } })) })
  expect(outcome).toBe("not_accepted")
})
test("does not expose a transport failure message", async () => {
  expect(await dispatchBuild(recipe, key, { transport: transport(() => { throw new Error(canary) }) })).toBe("unavailable")
})
test("does not follow a redirect or return its destination", async () => {
  let count = 0
  expect(await dispatchBuild(recipe, key, { transport: transport((_, init) => {
    count++
    expect(init.redirect).toBe("error")
    return new Response(null, { status: 302, headers: { Location: `https://example.invalid/${canary}` } })
  }) })).toBe("not_accepted")
  expect(count).toBe(1)
})
test("pre-cancellation does not call transport", async () => {
  let attempted = false
  expect(await dispatchBuild(recipe, key, { signal: AbortSignal.abort(), transport: transport(() => {
    attempted = true
    return new Response()
  }) })).toBe("cancelled")
  expect(attempted).toBe(false)
})
test("active cancellation becomes a fixed outcome", async () => {
  const controller = new AbortController()
  expect(await dispatchBuild(recipe, key, { signal: controller.signal, transport: transport(async (_, init) => {
    controller.abort()
    init.signal?.throwIfAborted()
    return new Response()
  }) })).toBe("cancelled")
})
test("timeout becomes a fixed outcome", async () => {
  expect(await dispatchBuild(recipe, key, { timeoutMs: 1, transport: transport(async (_, init) => {
    await new Promise((resolve) => setTimeout(resolve, 20))
    init.signal?.throwIfAborted()
    return new Response()
  }) })).toBe("timed_out")
})
test("rejects malformed token before network use", async () => {
  let attempted = false
  expect(await dispatchBuild(recipe, Buffer.from("invalid\r\nsecret"), { transport: transport(() => {
    attempted = true
    return new Response()
  }) })).toBe("unavailable")
  expect(attempted).toBe(false)
})
