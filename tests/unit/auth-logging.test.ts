// Production builds minify class names, so logs must not rely on them.
import { AccessDenied, AdapterError, Verification } from "@auth/core/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestSignInLink } from "../../src/app/sign-in/actions";
import { authConfig } from "../../src/server/auth/config";
import { prepareSignInLink } from "../../src/server/auth/links";

vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => void task(),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("../../src/server/auth/links", () => ({ prepareSignInLink: vi.fn() }));
// The limits (S101) need the database: tests/integration/rate-limits.test.ts.
vi.mock("../../src/server/auth/limits", () => ({
  checkLinkRequest: async () => "send",
}));

const ADDRESS = "priya@brightlane.in";
const TOKEN = "a".repeat(64);

let logged: string[];
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...parts) => {
    logged.push(parts.map(String).join(" "));
  });
  vi.stubEnv("AUTH_SECRET", "s".repeat(40));
  vi.stubEnv("AUTH_URL", "http://app.example.test");
  vi.stubEnv("DATABASE_URL", "postgresql://u:p@127.0.0.1:1/none");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** As a bundler leaves it: the class name is meaningless. */
const minified = <E extends Error>(error: E) =>
  Object.defineProperty(error, "name", { value: "t" });

// Everything an error might carry that must stay out of the log.
const secretive = (code: unknown) =>
  minified(
    Object.assign(new Error(`${ADDRESS} ${TOKEN}`), { code }) as Error,
  );

describe("auth logging", () => {
  const log = (error: Error) => authConfig().logger!.error!(error);

  it.each([
    ["AccessDenied", new AccessDenied(`${ADDRESS} ${TOKEN}`)],
    ["Verification", new Verification(`${ADDRESS} ${TOKEN}`)],
  ])("names an Auth.js %s error", (type, error) => {
    log(minified(error));
    expect(logged).toEqual([`[auth] event=authjs code=${type}`]);
  });

  it("includes the code of the underlying database error", () => {
    // Typed as taking a string; Auth.js also passes the underlying error.
    log(minified(new AdapterError(secretive("P1001") as never)));
    expect(logged).toEqual(["[auth] event=authjs code=AdapterError/P1001"]);
  });

  it.each([
    ["prepare", "link-request-failed"],
    ["deliver", "link-not-sent"],
  ])("logs a stable code when %s fails", async (step, event) => {
    const failure = secretive("ECONNREFUSED");
    vi.mocked(prepareSignInLink).mockImplementation(async () => {
      if (step === "prepare") throw failure;
      return () => Promise.reject(failure);
    });

    await requestSignInLink(ADDRESS);

    await vi.waitFor(() =>
      expect(logged).toEqual([`[auth] event=${event} code=ECONNREFUSED`]),
    );
  });

  it.each([ADDRESS, TOKEN, "two words", 42, undefined])(
    "never logs the unexpected code %j",
    async (code) => {
      vi.mocked(prepareSignInLink).mockRejectedValue(secretive(code));

      await requestSignInLink(ADDRESS);

      expect(logged).toEqual([
        "[auth] event=link-request-failed code=unknown",
      ]);
    },
  );
});
