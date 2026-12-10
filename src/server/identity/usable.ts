// Prisma drops `undefined` from a filter, and Postgres text cannot hold NUL.
export function isUsable(value: unknown): value is string {
  return typeof value === "string" && value !== "" && !value.includes("\0");
}
