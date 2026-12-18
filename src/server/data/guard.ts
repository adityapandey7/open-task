// A fail-closed backstop under the data layer: it only asserts and throws, and
// never rewrites a query.
//
// It checks that a query names *a* workspace, not that it names the right one;
// choosing the workspace is `forWorkspace`'s job. It does not inspect `include`
// or `select`.
import { Prisma, type PrismaClient } from "../../generated/prisma/client";
import { TenantGuardError } from "./errors";
import { MODEL_SCOPES } from "./models";

// Allow-lists: an operation not named here (including upsert) is denied.
const BY_WHERE = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "delete",
  "deleteMany",
]);
const BY_WHERE_WITH_DATA = new Set([
  "update",
  "updateMany",
  "updateManyAndReturn",
]);
const BY_DATA = new Set(["create", "createMany", "createManyAndReturn"]);
// What would change or remove an existing row.
const REWRITES = new Set([...BY_WHERE_WITH_DATA, "delete", "deleteMany"]);

type Row = Record<string, unknown>;

function isObject(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isScalar(value: unknown): boolean {
  // A scalar list column (a rule's weekdays, E08 S65): every element a scalar.
  if (Array.isArray(value)) return value.every(isScalar);
  return (
    value === null ||
    ["undefined", "string", "number", "boolean", "bigint"].includes(
      typeof value,
    ) ||
    value instanceof Date ||
    value instanceof Uint8Array ||
    value instanceof Prisma.Decimal
  );
}

function scopeValue(source: unknown, key: string, where: string): string {
  const value =
    isObject(source) && Object.hasOwn(source, key) ? source[key] : undefined;
  if (typeof value !== "string" || value === "") {
    throw new TenantGuardError(`${where}.${key} must be a non-empty string.`);
  }
  return value;
}

/** Data rows may only hold scalars, which rules out every relation operation. */
function scalarRow(row: unknown, operation: string): Row {
  if (!isObject(row)) {
    throw new TenantGuardError(`${operation} needs a data object.`);
  }
  for (const [field, value] of Object.entries(row)) {
    if (!isScalar(value)) {
      throw new TenantGuardError(
        `${operation} data.${field} is not a scalar; relation writes are not allowed.`,
      );
    }
  }
  return row;
}

export function assertTenantScoped(
  model: string | undefined,
  operation: string,
  args: unknown,
): void {
  if (model === undefined) {
    // $queryRaw, $executeRaw and their Unsafe forms have no model.
    throw new TenantGuardError(`${operation} (raw access) is not allowed.`);
  }
  const scope = Object.hasOwn(MODEL_SCOPES, model)
    ? MODEL_SCOPES[model as Prisma.ModelName]
    : undefined;
  if (scope?.kind !== "tenant" && scope?.kind !== "outbox") {
    throw new TenantGuardError(
      `${model} is ${scope?.kind ?? "unclassified"} and cannot be queried here.`,
    );
  }
  const { key } = scope;
  const { where, data } = (isObject(args) ? args : {}) as Row;
  const name = `${model}.${operation}`;
  if (scope.kind === "outbox") {
    // Add only, naming the workspace. No relations exist, so JSON is fine.
    if (operation !== "create" && operation !== "createMany") {
      throw new TenantGuardError(`${name}: ${model} can only be added to here.`);
    }
    for (const row of Array.isArray(data) ? data : [data]) {
      scopeValue(row, key, `${name} data`);
    }
    return;
  }
  if (scope.appendOnly && REWRITES.has(operation)) {
    throw new TenantGuardError(`${name}: ${model} is append-only.`);
  }

  if (BY_WHERE.has(operation)) {
    scopeValue(where, key, `${name} where`);
  } else if (BY_WHERE_WITH_DATA.has(operation)) {
    const scoped = scopeValue(where, key, `${name} where`);
    const row = scalarRow(data, name);
    if (row[key] !== undefined && row[key] !== scoped) {
      throw new TenantGuardError(`${name} cannot move a record elsewhere.`);
    }
  } else if (BY_DATA.has(operation)) {
    for (const row of Array.isArray(data) ? data : [data]) {
      scopeValue(scalarRow(row, name), key, `${name} data`);
    }
  } else {
    throw new TenantGuardError(`${name} is not allowed.`);
  }
}

export function withTenantGuard(client: PrismaClient) {
  return client.$extends({
    name: "tenant-guard",
    query: {
      // The top-level hook sees raw queries as well as model operations.
      async $allOperations({ model, operation, args, query }) {
        assertTenantScoped(model, operation, args);
        return query(args);
      },
    },
  });
}
