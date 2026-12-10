// S17: the list's address and paging.
import { describe, expect, it } from "vitest";
import {
  listHref,
  pageOf,
  pageSummary,
  parseListQuery,
} from "../../src/lib/task-list";

describe("the task list's address", () => {
  it("means page 1, soonest first, unless it says otherwise", () => {
    expect(parseListQuery({})).toEqual({ page: 1, order: "soonest" });
    expect(parseListQuery({ page: "3", order: "latest" })).toEqual({
      page: 3,
      order: "latest",
    });
    for (const page of ["0", "-2", "1.5", "two", ["2"], 1e20, NaN]) {
      expect(parseListQuery({ page }).page, String(page)).toBe(1);
    }
    expect(parseListQuery({ order: "owner" }).order).toBe("soonest");
  });

  it("is as short as it can be, and reads back the same", () => {
    expect(listHref({ page: 1, order: "soonest" })).toBe("/tasks");
    expect(listHref({ page: 2, order: "soonest" })).toBe("/tasks?page=2");
    expect(listHref({ page: 1, order: "latest" })).toBe("/tasks?order=latest");
    expect(listHref({ page: 3, order: "latest" })).toBe(
      "/tasks?order=latest&page=3",
    );
  });
});

describe("paging", () => {
  it("shows the last page for a page past the end", () => {
    expect(pageOf(63, 1)).toEqual({ page: 1, pages: 3, skip: 0 });
    expect(pageOf(63, 99)).toEqual({ page: 3, pages: 3, skip: 50 });
    expect(pageOf(50, 3)).toEqual({ page: 2, pages: 2, skip: 25 });
    expect(pageOf(0, 4)).toEqual({ page: 1, pages: 1, skip: 0 });
  });

  it("says which tasks are shown", () => {
    const rows = (length: number) => Array.from({ length });
    expect(
      pageSummary({ page: 3, pages: 3, total: 63, rows: rows(13) }),
    ).toBe("51 to 63 of 63 tasks. Page 3 of 3.");
    expect(pageSummary({ page: 1, pages: 1, total: 1, rows: rows(1) })).toBe(
      "1 to 1 of 1 task. Page 1 of 1.",
    );
  });
});
