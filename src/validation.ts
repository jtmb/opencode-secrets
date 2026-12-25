const RESERVED = /^(PATH|HOME|USERPROFILE|SYSTEMROOT|COMSPEC|PATHEXT|TEMP|TMP|SHELL|NODE_OPTIONS|LD_.*|DYLD_.*|BUN_.*|OPENCODE_.*)$/i

export function validateVariable(variable: string, existing: readonly string[] = []): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(variable) &&
    !RESERVED.test(variable) && !existing.some((value) => value.toUpperCase() === variable.toUpperCase())
}

export function validPassphrase(value: string, confirmation = value): boolean {
  return value === confirmation && !!value.trim() && value.length <= 1024 && [...value].length >= 12
}

/**
 * Card 29: an exact https origin such as `https://github.com` (no path, query, credentials or wildcard), or undefined.
 * Host-free without the URL global (the Desktop 2.6 Psychoscript sandbox has none): lowercase scheme and host, an
 * optional canonical port other than the default 443, no trailing slash. Host names only: letters, digits, dots and
 * hyphens (punycode for others; `*` is rejected).
 */
export function siteOrigin(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 256) return undefined
  const match = /^https:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)(?::([1-9][0-9]{0,4}))?$/.exec(value)
  if (!match) return undefined
  if (match[2] !== undefined) {
    const port = Number(match[2])
    if (port === 443 || port > 65535) return undefined
  }
  return value
}
