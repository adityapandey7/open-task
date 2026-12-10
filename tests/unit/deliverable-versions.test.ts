// S34: version numbering, what may be removed, and decision linkage.
import { describe, expect, it } from "vitest";
import {
  latestRequest,
  nextVersionNumber,
  removalBlock,
  versionTitle,
} from "../../src/lib/deliverable-versions";

describe("nextVersionNumber", () => {
  it("starts at 1 and goes one past the highest", () => {
    expect(nextVersionNumber([])).toBe(1);
    expect(nextVersionNumber([1])).toBe(2);
    expect(nextVersionNumber([3, 1, 2])).toBe(4);
  });

  it("reuses a number once the latest version was removed", () => {
    // 1, 2, 3 -> 3 removed -> the next one added is 3 again.
    expect(nextVersionNumber([2, 1])).toBe(3);
  });
});

describe("removalBlock", () => {
  it("allows only the latest version that was never shared", () => {
    expect(removalBlock({ version: 3, shared: false }, 3)).toBeNull();
  });

  it("refuses a shared version, latest or not, saying it was shared", () => {
    expect(removalBlock({ version: 3, shared: true }, 3)).toBe("shared");
    expect(removalBlock({ version: 2, shared: true }, 3)).toBe("shared");
  });

  it("refuses an older version that was never shared, saying a newer one exists", () => {
    expect(removalBlock({ version: 1, shared: false }, 2)).toBe("newer");
  });
});

describe("latestRequest", () => {
  const at = (day: number) => new Date(`2026-12-0${day}T09:00:00Z`);

  it("is null for a version nobody asked about", () => {
    expect(latestRequest([])).toBeNull();
  });

  it("picks the newest request, by time and then by id", () => {
    const a = { id: "a", requestedAt: at(1) };
    const b = { id: "b", requestedAt: at(3) };
    const c = { id: "c", requestedAt: at(3) };
    expect(latestRequest([a, b])).toBe(b);
    expect(latestRequest([b, a])).toBe(b);
    expect(latestRequest([b, c])).toBe(c);
    expect(latestRequest([c, b])).toBe(c);
  });
});

describe("versionTitle", () => {
  it("marks the current version", () => {
    expect(versionTitle(3, true)).toBe("Version 3 (current)");
    expect(versionTitle(2, false)).toBe("Version 2");
  });
});
