#!/usr/bin/env node
// Runs TypeScript's no-emit check with the installed compiler's own platform resolver (never the .bin shim, which
// differs between installs and operating systems). Works on Windows, WSL and Linux without a shell.
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const require = createRequire(join(root, "package.json"))
const pkg = dirname(require.resolve("typescript/package.json"))
const { default: resolveCompiler } = await import(pathToFileURL(join(pkg, "lib", "getExePath.js")).href)
const result = spawnSync(resolveCompiler(), ["--noEmit"], { cwd: root, stdio: "inherit", windowsHide: true })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
