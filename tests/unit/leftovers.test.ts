// The sweep of what killed test runs left behind (E00 S99), without a database:
// which names it accepts, and that it never fails or holds up a run.
import { mkdir, mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DATABASE_NAME,
  SAFE_AGE_MS,
  sweepBeforeRun,
  UPLOAD_FOLDER_NAME,
} from "../support/leftovers";
import { randomDatabaseName, randomUploadFolderName } from "../support/test-database";

describe("the names", () => {
  it("are those the test tools make", () => {
    expect(randomDatabaseName("test")).toMatch(DATABASE_NAME);
    expect(randomDatabaseName("e2e")).toMatch(DATABASE_NAME);
    expect(randomUploadFolderName()).toMatch(UPLOAD_FOLDER_NAME);
  });

  it.each([
    "opentask",
    "postgres",
    "template0",
    "opentask_dev",
    "opentask_dev_0123456789ab",
    "opentask_test_",
    "opentask_test_ab12",
    "opentask_test_0123456789abc",
    "opentask_test_0123456789ag",
    "opentask_test_0123456789AB",
    "opentask_test_0123456789ab\n",
    "opentask_test_0123456789ab_copy",
    "my_opentask_test_0123456789ab",
    "OPENTASK_TEST_0123456789ab",
  ])("exclude the database %j", (name) => {
    expect(name).not.toMatch(DATABASE_NAME);
  });

  it.each([
    "opentask-e2e-files-",
    "opentask-e2e-files-ab12",
    "opentask-e2e-files-0123456789abc",
    "opentask-e2e-files-0123456789ab.bak",
    "x-opentask-e2e-files-0123456789ab",
    "opentask-files-0123456789ab",
  ])("exclude the folder %j", (name) => {
    expect(name).not.toMatch(UPLOAD_FOLDER_NAME);
  });
});

describe("sweepBeforeRun", () => {
  const folder = randomUploadFolderName();
  let directory: string;
  let server: Server;
  let connections: number;
  let silentUrl: string;
  const log = vi.fn();

  beforeEach(async () => {
    // Its own directory with one old upload folder, never the real temporary one.
    directory = await mkdtemp(join(tmpdir(), "opentask-leftovers-"));
    await mkdir(join(directory, folder));
    const old = new Date(Date.now() - SAFE_AGE_MS - 60_000);
    await utimes(join(directory, folder), old, old);

    // Accepts connections and never answers.
    connections = 0;
    server = createServer((socket) => {
      connections += 1;
      socket.on("error", () => {});
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    silentUrl = `postgresql://user:pass@127.0.0.1:${port}/opentask`;

    log.mockClear();
    vi.spyOn(console, "log").mockImplementation(log);
    vi.spyOn(console, "warn").mockImplementation(log);
    vi.stubEnv("TEST_DB_SWEEP", "");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    server.close();
    await rm(directory, { recursive: true, force: true });
  });

  it("only warns, and touches nothing, when the server is not on this machine", async () => {
    await sweepBeforeRun("postgresql://user:pass@db.example.com/opentask", { directory });

    expect(log.mock.calls).toEqual([
      ['[test sweep] skipped: Refusing: "db.example.com" is not a server on this machine.'],
    ]);
    expect(await readdir(directory)).toEqual([folder]);
  });

  it("only warns when no server is listening", async () => {
    const closed = silentUrl;
    await new Promise((resolve) => server.close(resolve));

    await sweepBeforeRun(closed, { directory });

    expect(log.mock.calls).toEqual([[expect.stringMatching(/^\[test sweep\] skipped: .+/)]]);
  });

  it("gives up in time on a server that does not answer", async () => {
    const start = Date.now();
    await sweepBeforeRun(silentUrl, { directory, timeLimitMs: 300 });

    expect(Date.now() - start).toBeLessThan(3_000);
    expect(connections).toBe(1);
    expect(log.mock.calls).toEqual([[expect.stringMatching(/^\[test sweep\] skipped: .+/)]]);
  });

  it.each(["off", "0", "false"])("does nothing with TEST_DB_SWEEP=%s", async (value) => {
    vi.stubEnv("TEST_DB_SWEEP", value);

    await sweepBeforeRun(silentUrl, { directory, timeLimitMs: 300 });

    expect(connections).toBe(0);
    expect(log).not.toHaveBeenCalled();
    expect(await readdir(directory)).toEqual([folder]);
  });
});
