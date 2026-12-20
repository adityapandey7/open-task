import { describe, expect, it, vi } from "vitest";
import { IMPORT_MAX_BYTES } from "../../src/lib/import-file";
import {
  googleSheetFetcher,
  isGoogleContentUrl,
  sheetFetcher,
} from "../../src/server/import/sheet-fetcher";
import { fakeSheetFetcher } from "../support/fake-sheet-fetcher";

const ID = "1BxiMVs0XRA5nFMdKvBdBZjgmUpVa7TvB2q9HwPcEfGh";
const URL_OK = `https://docs.google.com/spreadsheets/d/${ID}/export?format=csv`;

const csv = (text = "a,b\r\n1,2\r\n", headers: Record<string, string> = {}) =>
  new Response(text, { status: 200, headers: { "content-type": "text/csv", ...headers } });
const redirect = (location: string, status = 307) =>
  new Response(null, { status, headers: { location } });

const fetcher = (...answers: (Response | Error)[]) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = vi.fn(async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = answers.shift();
    if (!next) throw new Error("unexpected request");
    if (next instanceof Error) throw next;
    return next;
  });
  return { calls, fetcher: googleSheetFetcher(impl as unknown as typeof fetch, 500) };
};

describe("the real fetcher", () => {
  it("fetches only the export address, with redirects handled by hand", async () => {
    const { calls, fetcher: f } = fetcher(csv());
    const result = await f.fetchCsv(URL_OK);
    expect(result.status).toBe("ok");
    expect(result.status === "ok" && result.bytes.toString()).toBe("a,b\r\n1,2\r\n");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(URL_OK);
    expect(calls[0].init.redirect).toBe("manual");
    expect(calls[0].init.credentials).toBe("omit");
    expect(calls[0].init.signal).toBeDefined();
  });

  it("refuses any other address without a request", async () => {
    for (const url of [
      `https://evil.com/spreadsheets/d/${ID}/export?format=csv`,
      `http://docs.google.com/spreadsheets/d/${ID}/export?format=csv`,
      `https://docs.google.com/spreadsheets/d/${ID}/export?format=csv&gid=1x`,
      `https://docs.google.com/spreadsheets/d/${ID}/export?format=csv#x`,
      `https://docs.google.com:444/spreadsheets/d/${ID}/export?format=csv`,
      `https://docs.google.com.evil.com/spreadsheets/d/${ID}/export?format=csv`,
      `https://user@docs.google.com/spreadsheets/d/${ID}/export?format=csv`,
      "https://127.0.0.1/",
    ]) {
      const { calls, fetcher: f } = fetcher();
      expect((await f.fetchCsv(url)).status, url).toBe("unavailable");
      expect(calls).toHaveLength(0);
    }
  });

  it("reads a redirect to the sign-in page, or anywhere else, as not shared, and does not follow it", async () => {
    for (const location of [
      "https://accounts.google.com/ServiceLogin?continue=x",
      "https://evil.com/",
      "http://doc-0k.googleusercontent.com/export/x",
      "https://doc-0k.googleusercontent.com.evil.com/x",
      "https://user@doc-0k.googleusercontent.com/x",
      "https://doc-0k.googleusercontent.com:8443/x",
      "https://127.0.0.1/x",
      "https://169.254.169.254/latest/meta-data",
    ]) {
      const { calls, fetcher: f } = fetcher(redirect(location));
      expect((await f.fetchCsv(URL_OK)).status, location).toBe("not-shared");
      expect(calls, location).toHaveLength(1);
    }
    for (const status of [301, 302, 303, 307, 308]) {
      const { fetcher: f } = fetcher(redirect("https://accounts.google.com/", status));
      expect((await f.fetchCsv(URL_OK)).status).toBe("not-shared");
    }
    const { fetcher: f } = fetcher(new Response(null, { status: 302 }));
    expect((await f.fetchCsv(URL_OK)).status).toBe("not-shared");
  });

  it("follows Google's own content host, at most twice, and sends nothing else along", async () => {
    const hop = "https://doc-0k-5s-sheets.googleusercontent.com/export/abc?id=1";
    const { calls, fetcher: f } = fetcher(redirect(hop), csv("x\r\ny\r\n"));
    const result = await f.fetchCsv(URL_OK);
    expect(result.status).toBe("ok");
    expect(calls.map((c) => c.url)).toEqual([URL_OK, hop]);
    expect(calls[1].init.redirect).toBe("manual");
    expect(calls[1].init.credentials).toBe("omit");

    const again = fetcher(redirect(hop), redirect(hop), redirect(hop), csv());
    expect((await again.fetcher.fetchCsv(URL_OK)).status).toBe("not-shared");
    expect(again.calls).toHaveLength(3);
  });

  it("maps the statuses", async () => {
    const status = async (code: number) =>
      (await fetcher(new Response("x", { status: code })).fetcher.fetchCsv(URL_OK)).status;
    expect(await status(401)).toBe("not-shared");
    expect(await status(403)).toBe("not-shared");
    expect(await status(404)).toBe("not-found");
    expect(await status(400)).toBe("not-found");
    expect(await status(429)).toBe("unavailable");
    expect(await status(500)).toBe("unavailable");
    expect(await status(503)).toBe("unavailable");
    expect(await status(202)).toBe("unavailable");
  });

  it("reads an HTML answer as the sign-in page and other types as not CSV", async () => {
    const type = async (contentType: string) =>
      (
        await fetcher(
          new Response("x", { status: 200, headers: { "content-type": contentType } }),
        ).fetcher.fetchCsv(URL_OK)
      ).status;
    expect(await type("text/html; charset=utf-8")).toBe("not-shared");
    expect(await type("application/pdf")).toBe("not-csv");
    expect(await type("application/json")).toBe("not-csv");
    expect(await type("text/csv; charset=utf-8")).toBe("ok");
    expect(await type("text/plain")).toBe("ok");
    expect(await type("application/octet-stream")).toBe("ok");
  });

  it("stops at the file size limit, whether it is declared or only streamed", async () => {
    const declared = await fetcher(
      csv("x", { "content-length": String(IMPORT_MAX_BYTES + 10) }),
    ).fetcher.fetchCsv(URL_OK);
    expect(declared).toEqual({ status: "too-large", size: IMPORT_MAX_BYTES + 10 });

    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1024 * 1024;
        controller.enqueue(new Uint8Array(1024 * 1024).fill(97));
        if (sent > 100 * 1024 * 1024) controller.close();
      },
    });
    const streamed = await fetcher(
      new Response(stream, { status: 200, headers: { "content-type": "text/csv" } }),
    ).fetcher.fetchCsv(URL_OK);
    expect(streamed.status).toBe("too-large");
    // It did not read on to the end.
    expect(sent).toBeLessThan(20 * 1024 * 1024);

    const exact = await fetcher(csv("a".repeat(IMPORT_MAX_BYTES))).fetcher.fetchCsv(URL_OK);
    expect(exact.status).toBe("ok");
  });

  it("answers timeout when the time limit passes, and unavailable when the network fails", async () => {
    const slow = googleSheetFetcher(
      ((_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        })) as unknown as typeof fetch,
      30,
    );
    expect((await slow.fetchCsv(URL_OK)).status).toBe("timeout");
    expect((await fetcher(new TypeError("fetch failed")).fetcher.fetchCsv(URL_OK)).status).toBe(
      "unavailable",
    );
  });
});

describe("isGoogleContentUrl", () => {
  it("accepts Google's content hosts over https only", () => {
    const base = URL_OK;
    expect(isGoogleContentUrl("https://doc-0k-5s-sheets.googleusercontent.com/x", base)).toBe(true);
    expect(isGoogleContentUrl("https://googleusercontent.com/x", base)).toBe(false);
    expect(isGoogleContentUrl("/relative/path", base)).toBe(false);
    expect(isGoogleContentUrl("not a url", base)).toBe(false);
    expect(isGoogleContentUrl("https://xgoogleusercontent.com/x", base)).toBe(false);
  });
});

describe("which fetcher the app uses", () => {
  it("is the fake only under the e2e flag", async () => {
    expect(await sheetFetcher({ E2E_TEST_CLOCK: "1" })).toBe(fakeSheetFetcher);
    for (const env of [{}, { E2E_TEST_CLOCK: "0" }, { E2E_TEST_CLOCK: "true" }, { E2E_TEST_CLOCK: "" }]) {
      expect(await sheetFetcher(env)).not.toBe(fakeSheetFetcher);
    }
  });
});

describe("the fake fetcher", () => {
  it("refuses an address other than the app's own export address", async () => {
    expect((await fakeSheetFetcher.fetchCsv("https://evil.com/x")).status).toBe("unavailable");
    expect((await fakeSheetFetcher.fetchCsv(URL_OK)).status).toBe("ok");
  });
});
