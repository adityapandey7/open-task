/** Only databases named like this may be created, dropped or truncated. */
const DISPOSABLE_NAME = /^opentask_(test|e2e)_[a-z0-9]+$/;

// pg lets these query parameters override what the rest of the URL says.
const OVERRIDING_PARAMS = ["host", "hostaddr", "port", "dbname", "database"];

function parse(url: string) {
  const parsed = new URL(url);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) {
    throw new Error("Refusing: not a postgres connection URL.");
  }
  const override = OVERRIDING_PARAMS.find((p) => parsed.searchParams.has(p));
  if (override) {
    throw new Error(`Refusing: "${override}" query parameter in database URL.`);
  }
  return {
    host: parsed.hostname,
    port: parsed.port || "5432",
    database: decodeURIComponent(parsed.pathname.slice(1)),
  };
}

/**
 * Throws unless `targetUrl` points at a disposable database on the same host
 * and port as `configuredUrl`. Call before any destructive operation.
 * Returns the database name.
 */
export function assertDisposableDatabase(
  targetUrl: string,
  configuredUrl: string,
): string {
  const target = parse(targetUrl);
  const configured = parse(configuredUrl);
  if (target.host !== configured.host || target.port !== configured.port) {
    throw new Error(
      `Refusing: ${target.host}:${target.port} is not the configured server ${configured.host}:${configured.port}.`,
    );
  }
  if (!DISPOSABLE_NAME.test(target.database)) {
    throw new Error(
      `Refusing: "${target.database}" is not a disposable test database.`,
    );
  }
  return target.database;
}

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Throws unless the URL points at a Postgres server on this machine. */
export function assertLocalServer(configuredUrl: string): void {
  const { host } = parse(configuredUrl);
  if (!LOCAL_HOSTS.includes(host)) {
    throw new Error(`Refusing: "${host}" is not a server on this machine.`);
  }
}
