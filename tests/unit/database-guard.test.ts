import { describe, expect, it } from "vitest";
import { assertDisposableDatabase, assertLocalServer } from "../support/database-guard";
import {
  createDatabase,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = "postgresql://user:pass@127.0.0.1:5434/opentask";
const on = (database: string, server = "127.0.0.1:5434") =>
  `postgresql://user:pass@${server}/${database}`;

describe("assertDisposableDatabase", () => {
  it.each(["opentask_test_ab12", "opentask_e2e_ab12"])("allows %s", (name) => {
    expect(assertDisposableDatabase(on(name), configured)).toBe(name);
  });

  it("allows the generated names", () => {
    for (const kind of ["test", "e2e"] as const) {
      const name = randomDatabaseName(kind);
      expect(assertDisposableDatabase(on(name), configured)).toBe(name);
    }
  });

  it.each([
    "opentask",
    "postgres",
    "",
    "opentask_test_",
    "opentask_dev_ab12",
    "other_opentask_test_ab12",
    "opentask_test_ab12-prod",
    'opentask_test_a%22%3B%20DROP%20DATABASE%20opentask',
  ])("refuses database %j", (name) => {
    expect(() => assertDisposableDatabase(on(name), configured)).toThrow(
      /Refusing/,
    );
  });

  it.each(["127.0.0.1:5432", "127.0.0.1:5433", "db.example.com:5434", "127.0.0.1"])(
    "refuses a test database on %s",
    (server) => {
      expect(() =>
        assertDisposableDatabase(on("opentask_test_ab12", server), configured),
      ).toThrow(/not the configured server/);
    },
  );

  it.each(["host=db.example.com", "port=5432", "dbname=opentask", "database=opentask"])(
    "refuses the overriding query parameter %s",
    (query) => {
      expect(() =>
        assertDisposableDatabase(`${on("opentask_test_ab12")}?${query}`, configured),
      ).toThrow(/query parameter/);
    },
  );

  it.each([
    "opentask_test_ab12%0A",
    "opentask_test_ab12%00",
    "opentask_test_ab12%20",
    "opentask_test_ab12/",
    "opentask_test_ab12%2Fopentask",
    "opentask_test_ab12/../opentask",
    "opentask_test_ab12/%2e%2e/opentask",
    "OPENTASK_TEST_AB12",
    "opentask#opentask_test_ab12",
    "opentask?x=opentask_test_ab12",
  ])("refuses the hostile database path %j", (path) => {
    expect(() => assertDisposableDatabase(on(path), configured)).toThrow(
      /not a disposable test database/,
    );
  });

  it.each([
    "postgresql://127.0.0.1:5434@evil.example:5434/opentask_test_ab12",
    "postgresql://user:pass@127.0.0.1:5434\\@evil.example/opentask_test_ab12",
    "postgresql://user:pass@127.0.0.1:5434,evil.example:5434/opentask_test_ab12",
    "postgresql://user:pass@127.0.0.1:5434/opentask_test_ab12?%68ost=evil.example",
    "postgresql://user:pass@127.0.0.1:5434/opentask_test_ab12?hostaddr=10.0.0.1",
    "http://127.0.0.1:5434/opentask_test_ab12",
    "socket:/tmp?db=opentask_test_ab12",
    "/var/run/postgresql opentask_test_ab12",
  ])("refuses the hostile URL %j", (url) => {
    expect(() => assertDisposableDatabase(url, configured)).toThrow();
  });

  it("stops createDatabase before it connects", async () => {
    await expect(createDatabase(on("opentask"), configured)).rejects.toThrow(
      /not a disposable test database/,
    );
  });

  it("stops dropDatabase before it connects", async () => {
    await expect(dropDatabase(on("opentask"), configured)).rejects.toThrow(
      /not a disposable test database/,
    );
  });
});

describe("assertLocalServer", () => {
  it.each(["127.0.0.1:5434", "localhost:5434", "localhost", "[::1]:5434"])(
    "allows %s",
    (server) => {
      expect(() => assertLocalServer(on("opentask", server))).not.toThrow();
    },
  );

  it.each([
    on("opentask", "db.example.com:5434"),
    on("opentask", "10.0.0.5:5434"),
    on("opentask", "localhost.example.com:5434"),
    `${on("opentask")}?host=db.example.com`,
    "postgresql://127.0.0.1:5434@evil.example:5434/opentask",
    "postgresql:///opentask",
    "http://127.0.0.1:5434/opentask",
  ])("refuses %s", (url) => {
    expect(() => assertLocalServer(url)).toThrow(/Refusing/);
  });
});
