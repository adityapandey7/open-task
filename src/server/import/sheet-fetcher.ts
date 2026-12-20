// Fetching one Google Sheet as CSV (E09 S77), behind an adapter so that tests
// use a fake and never reach the network.
//
// The caller passes the address that `sheetExportUrl` built; it is checked
// again here against the one allowed shape. Redirects are never followed
// blindly (`redirect: "manual"`): Google sends a link-shared sheet's export to
// its own content host, which is followed (at most twice, https, a host that
// ends in `.googleusercontent.com`, no port, no user information); a redirect
// to anything else, the sign-in page above all, means the sheet is not shared.
import { IMPORT_MAX_BYTES } from "../../lib/import-file";
import { testClockEnabled } from "../jobs/test-clock";

export type SheetFetchResult =
  | { status: "ok"; bytes: Buffer }
  /** A sign-in page, a redirect elsewhere, 401 or 403. */
  | { status: "not-shared" }
  | { status: "not-found" }
  | { status: "too-large"; size: number }
  | { status: "timeout" }
  /** Anything else that went wrong on Google's side or on the way. */
  | { status: "unavailable" }
  /** Answered, but not with text that could be a CSV. */
  | { status: "not-csv" };

export interface SheetFetcher {
  /** `url` is the export address built by `sheetExportUrl`. */
  fetchCsv(url: string): Promise<SheetFetchResult>;
}

export const SHEET_FETCH_TIMEOUT_MS = 10_000;
const MAX_HOPS = 2;

const EXPORT_URL =
  /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,100}\/export\?format=csv(?:&gid=\d{1,15})?$/;

/** Where a redirect may lead: Google's own content host, over https. */
export function isGoogleContentUrl(location: string, base: string): boolean {
  let url: URL;
  try {
    url = new URL(location, base);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.googleusercontent\.com$/.test(
      url.hostname,
    )
  );
}

const TEXT_TYPES = /^(text\/(csv|plain|comma-separated-values)|application\/(csv|octet-stream))\b/i;

async function readCapped(
  response: Response,
): Promise<{ bytes: Buffer } | { over: number }> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > IMPORT_MAX_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return { over: declared };
  }
  const parts: Buffer[] = [];
  let total = 0;
  if (response.body) {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      total += chunk.byteLength;
      if (total > IMPORT_MAX_BYTES) {
        await response.body.cancel().catch(() => undefined);
        return { over: total };
      }
      parts.push(Buffer.from(chunk));
    }
  }
  return { bytes: Buffer.concat(parts, total) };
}

/** The real fetcher. `fetchImpl` is only replaced by the unit tests of it. */
export function googleSheetFetcher(
  fetchImpl: typeof fetch = fetch,
  timeoutMs = SHEET_FETCH_TIMEOUT_MS,
): SheetFetcher {
  return {
    async fetchCsv(url) {
      if (!EXPORT_URL.test(url)) return { status: "unavailable" };
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        let at = url;
        for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
          const response = await fetchImpl(at, {
            method: "GET",
            redirect: "manual",
            signal,
            credentials: "omit",
            headers: { accept: "text/csv, text/plain;q=0.9" },
          });
          if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get("location");
            await response.body?.cancel().catch(() => undefined);
            if (
              location &&
              hop < MAX_HOPS &&
              isGoogleContentUrl(location, at)
            ) {
              at = new URL(location, at).toString();
              continue;
            }
            return { status: "not-shared" };
          }
          if (response.status === 401 || response.status === 403) {
            await response.body?.cancel().catch(() => undefined);
            return { status: "not-shared" };
          }
          if (response.status === 404 || response.status === 400) {
            await response.body?.cancel().catch(() => undefined);
            return { status: "not-found" };
          }
          if (response.status !== 200) {
            await response.body?.cancel().catch(() => undefined);
            return { status: "unavailable" };
          }
          const type = response.headers.get("content-type") ?? "";
          if (/^text\/html\b/i.test(type)) {
            // The sign-in page, sent as an answer.
            await response.body?.cancel().catch(() => undefined);
            return { status: "not-shared" };
          }
          if (type !== "" && !TEXT_TYPES.test(type)) {
            await response.body?.cancel().catch(() => undefined);
            return { status: "not-csv" };
          }
          const read = await readCapped(response);
          return "over" in read
            ? { status: "too-large", size: read.over }
            : { status: "ok", bytes: read.bytes };
        }
        return { status: "not-shared" };
      } catch (error) {
        const name = (error as { name?: string })?.name;
        return name === "TimeoutError" || name === "AbortError"
          ? { status: "timeout" }
          : { status: "unavailable" };
      }
    },
  };
}

/**
 * The fetcher the app uses. Under the e2e flag only, the fake of the tests is
 * used instead, so a real deployment cannot be switched to it.
 */
export async function sheetFetcher(
  env: Record<string, string | undefined> = process.env,
): Promise<SheetFetcher> {
  if (testClockEnabled(env)) {
    const fake = await import("../../../tests/support/fake-sheet-fetcher");
    return fake.fakeSheetFetcher;
  }
  return googleSheetFetcher();
}
