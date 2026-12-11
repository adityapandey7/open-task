// The task list's address and paging (S17), shared by the page and the server.

export const PAGE_SIZE = 25;

export type DueOrder = "soonest" | "latest";

export interface ListQuery {
  page: number;
  order: DueOrder;
}

/** Anything unusable means the first page, soonest first. */
export function parseListQuery(raw: {
  page?: unknown;
  order?: unknown;
}): ListQuery {
  const { page, order } = raw;
  const number =
    typeof page === "number"
      ? page
      : typeof page === "string" && /^\d{1,7}$/.test(page)
        ? Number(page)
        : 1;
  return {
    page:
      Number.isInteger(number) && number >= 1 && number <= 9_999_999
        ? number
        : 1,
    order: order === "latest" ? "latest" : "soonest",
  };
}

export function listHref({ page, order }: ListQuery): string {
  const search = new URLSearchParams();
  if (order === "latest") search.set("order", order);
  if (page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `/tasks?${query}` : "/tasks";
}

/** A page past the end is the last page. */
export function pageOf(total: number, asked: number) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(asked, pages);
  return { page, pages, skip: (page - 1) * PAGE_SIZE };
}

/** "26 to 50 of 63 tasks. Page 2 of 3." */
export function pageSummary(
  list: {
    page: number;
    pages: number;
    total: number;
    rows: unknown[];
  },
  /** How a number is written; plain digits unless a page asks otherwise. */
  format: (count: number) => string = String,
): string {
  const first = (list.page - 1) * PAGE_SIZE + 1;
  const last = first + list.rows.length - 1;
  const noun = list.total === 1 ? "task" : "tasks";
  return `${format(first)} to ${format(last)} of ${format(list.total)} ${noun}. Page ${format(list.page)} of ${format(list.pages)}.`;
}
