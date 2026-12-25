import { expect, test } from "bun:test"
import { siteOrigin } from "./validation"

test("siteOrigin accepts exact lowercase https origins without a default 443 port", () => {
  for (const good of [
    "https://github.com",
    "https://sub.example.com",
    "https://a-b.example.co.uk",
    "https://xn--bcher-kva.example",
    "https://github.com:8443",
    "https://github.com:1",
    "https://github.com:65535",
    "https://" + "a".repeat(63) + ".example",
  ]) expect(siteOrigin(good)).toBe(good)
})

test("siteOrigin rejects schemes, paths, credentials, wildcards, uppercase, leading-zero ports and oversized values", () => {
  for (const bad of [
    "http://github.com",
    "https://github.com/",
    "https://github.com/login",
    "https://github.com?x=1",
    "https://github.com#x",
    "https://*.github.com",
    "https://u:p@github.com",
    "github.com",
    "HTTPS://github.com",
    "https://GitHub.com",
    "https://github.com:443",
    "https://github.com:0",
    "https://github.com:0443",
    "https://github.com:8443x",
    "https://github.com:65536",
    "https://-bad.example",
    "https://bad-.example",
    "https://a..b.example",
    "https://.example.com",
    "https://example.com.",
    "https://" + "a".repeat(250) + ".com",
    "https://github.com\n",
    42,
    null,
  ]) expect(siteOrigin(bad)).toBeUndefined()
})
