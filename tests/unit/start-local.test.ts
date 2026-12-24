import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { COMMANDS, startLocal, whoAnswers } from "../../scripts/start-local.mjs";

const SECRET = "x".repeat(32);

/** Runs the start with commands that only write down that they were called. */
async function start(
  options: { found?: "app" | "other" | null; fails?: string[]; secret?: string; pollMs?: string } = {},
) {
  const ran: string[] = [];
  const said: string[] = [];
  let env: Record<string, string> | undefined;
  const code = await startLocal({
    answers: async () => options.found ?? null,
    secret: options.secret ?? SECRET,
    pollMs: options.pollMs ?? "",
    log: (line: string) => said.push(line),
    run: (command: string, opts: { env?: Record<string, string> } = {}) => {
      ran.push(command);
      if (command === COMMANDS.app) env = opts.env;
      return options.fails?.includes(command) ? 1 : 0;
    },
  });
  return { code, ran, env, said: said.join("\n") };
}

describe("npm run local", () => {
  it("starts the database, brings it up to date, then the app with its timed jobs", async () => {
    const { code, ran, env } = await start();
    expect(code).toBe(0);
    expect(ran).toEqual([COMMANDS.dockerRuns, COMMANDS.database, COMMANDS.migrate, COMMANDS.app]);
    expect(env).toEqual({ JOBS_POLL_MS: "60000" });
  });

  it("is only reachable from this computer", () => {
    expect(COMMANDS.app).toMatch(/ -H 127\.0\.0\.1$/);
  });

  it("keeps a JOBS_POLL_MS that is set", async () => {
    expect((await start({ pollMs: "5000" })).env).toEqual({ JOBS_POLL_MS: "5000" });
  });

  it("starts Docker first when it does not run", async () => {
    const { code, ran } = await start({ fails: [COMMANDS.dockerRuns] });
    expect(code).toBe(0);
    expect(ran.slice(0, 3)).toEqual([COMMANDS.dockerRuns, COMMANDS.startDocker, COMMANDS.database]);
  });

  it("leaves a running app alone, and does not touch another program's port", async () => {
    const running = await start({ found: "app" });
    expect(running).toMatchObject({ code: 0, ran: [] });
    expect(running.said).toContain("already running");
    const taken = await start({ found: "other" });
    expect(taken).toMatchObject({ code: 1, ran: [] });
    expect(taken.said).toContain("port 3000");
  });

  it.each([
    ["Docker", [COMMANDS.dockerRuns, COMMANDS.startDocker], "Open Docker Desktop yourself"],
    ["the database", [COMMANDS.database], "database did not start"],
    ["the update of the database", [COMMANDS.migrate], "brought up to date"],
  ])("says what to do and does not start the app when %s fails", async (_what, fails, text) => {
    const { code, ran, said } = await start({ fails });
    expect(code).toBe(1);
    expect(ran).not.toContain(COMMANDS.app);
    expect(said).toContain(text);
  });

  it("does not start without a secret for the sign-in links", async () => {
    const { code, ran, said } = await start({ secret: "short" });
    expect(code).toBe(1);
    expect(ran).toEqual([]);
    expect(said).toContain("AUTH_SECRET");
  });
});

describe("whoAnswers", () => {
  let server: Server | undefined;
  afterEach(() => new Promise((done) => (server ? server.close(done) : done(undefined))));

  const serve = async (body: string) => {
    server = createServer((_request, response) => response.end(body));
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  it("knows the app, another program, and nothing", async () => {
    expect(await whoAnswers(await serve("<title>Sign in - Open Task</title>"))).toBe("app");
    const address = await new Promise<string>((done) =>
      server!.close(() => void serve("something else").then(done)),
    );
    expect(await whoAnswers(address)).toBe("other");
    await new Promise((done) => server!.close(done));
    server = undefined;
    expect(await whoAnswers(address)).toBeNull();
  });
});
