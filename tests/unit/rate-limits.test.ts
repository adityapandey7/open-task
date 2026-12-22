import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { callerNetwork, LIMITS } from "../../src/lib/rate-limits";
import {
  contentSecurityPolicy,
  FILE_POLICY,
  FILE_ROUTES,
  securityHeaders,
} from "../../src/lib/security-headers";
import { LINK_LIFETIME_SECONDS } from "../../src/server/auth/config";

describe("callerNetwork", () => {
  it.each([
    ["no proxy is configured", "203.0.113.9", undefined, null],
    ["the setting is not a number", "203.0.113.9", "yes", null],
    ["the setting is zero", "203.0.113.9", "0", null],
    ["there is no header", null, "1", null],
    ["there are fewer entries than proxies", "203.0.113.9", "2", null],
    ["the entry is not an address", "unknown", "1", null],
    ["one proxy added the last entry", "6.6.6.6, 203.0.113.9", "1", "203.0.113.9"],
    ["two proxies: the second from the right", "6.6.6.6, 203.0.113.9, 10.0.0.1", "2", "203.0.113.9"],
    ["IPv4 written as IPv6", "::ffff:203.0.113.9", "1", "203.0.113.9"],
    ["IPv6: its /64", "2001:DB8:1:2:a:b:c:d", "1", "2001:db8:1:2::/64"],
    ["IPv6 shortened: the same /64", "2001:db8:1:2::d", "1", "2001:db8:1:2::/64"],
    ["IPv6 with zeros left out", "2001:0db8::1", "1", "2001:db8:0:0::/64"],
  ])("when %s", (_name, header, hops, expected) => {
    expect(callerNetwork(header, hops)).toBe(expected);
  });
});

describe("the limits", () => {
  it("skip an address only while the links it was already sent still work", () => {
    for (const limit of [LIMITS.signInAddress, LIMITS.signUpAddress]) {
      expect(limit.windowMs).toBeLessThanOrEqual(LINK_LIFETIME_SECONDS * 1000);
    }
  });
});

describe("the security headers", () => {
  it("allow eval and sockets in development only", () => {
    expect(contentSecurityPolicy(true)).toMatch(/'unsafe-eval'.* ws:/);
    expect(contentSecurityPolicy(false)).not.toMatch(/unsafe-eval|ws:/);
  });

  it("list every route that sets a policy of its own, with that policy", () => {
    const app = join(import.meta.dirname, "../../src/app");
    const own = readdirSync(app, { recursive: true, encoding: "utf8" })
      .filter((file) => /route\.ts$/.test(file))
      .flatMap((file) => {
        const policy = /"content-security-policy": "([^"]+)"/.exec(readFileSync(join(app, file), "utf8"));
        if (!policy) return [];
        const path = file
          .split(sep)
          .slice(0, -1)
          .filter((part) => !part.startsWith("("))
          .map((part) => part.replace(/^\[(.+)\]$/, ":$1"));
        return [[`/${path.join("/")}`, policy[1]]];
      });
    expect(own.sort()).toEqual(FILE_ROUTES.map((route) => [route, FILE_POLICY]).sort());
  });

  it("name no other site", () => {
    expect(contentSecurityPolicy(false)).not.toMatch(/https?:|\*/);
    expect(securityHeaders(false).map(({ key }) => key)).toContain("Strict-Transport-Security");
  });
});
