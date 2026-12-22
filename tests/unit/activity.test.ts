// S14: the shape of an entry, and that nothing can rewrite one.
import { describe, expect, it, vi } from "vitest";
import { assertTenantScoped } from "../../src/server/data/guard";
import { TenantGuardError } from "../../src/server/data/errors";
import { changesBetween, recordChanges } from "../../src/server/work/activity";

describe("changes between two states", () => {
  it("names each changed field with its old and new value", () => {
    expect(
      changesBetween(
        { title: "Old", priority: "LOW", dueDate: "2026-12-10" },
        { title: "New", priority: "LOW", dueDate: null },
      ),
    ).toEqual([
      { field: "title", oldValue: "Old", newValue: "New" },
      { field: "dueDate", oldValue: "2026-12-10", newValue: null },
    ]);
  });

  it("counts a first value as a change from nothing, and skips empty ones", () => {
    expect(changesBetween({}, { title: "New", client: null })).toEqual([
      { field: "title", oldValue: null, newValue: "New" },
    ]);
  });
});

describe("recording", () => {
  const origin = { actorId: "m1", source: "WHATSAPP" } as const;
  const entity = { entityType: "task", entityId: "t1" } as const;

  it("stores actor, field, values and source for each change", async () => {
    const append = vi.fn(async () => {});
    const listFor = vi.fn(async () => []);

    await recordChanges({ activity: { append, listFor, latestOf: vi.fn(async () => null), firstAt: vi.fn(async () => null), portalFeed: vi.fn() } }, origin, entity, [
      { field: "status", oldValue: "Not started", newValue: "Completed" },
    ]);

    expect(append).toHaveBeenCalledWith([
      {
        entityType: "task",
        entityId: "t1",
        actorId: "m1",
        source: "WHATSAPP",
        field: "status",
        oldValue: "Not started",
        newValue: "Completed",
      },
    ]);
  });

  it("writes nothing when nothing changed", async () => {
    const append = vi.fn(async () => {});
    const listFor = vi.fn(async () => []);
    await recordChanges({ activity: { append, listFor, latestOf: vi.fn(async () => null), firstAt: vi.fn(async () => null), portalFeed: vi.fn() } }, origin, entity, []);
    expect(append).not.toHaveBeenCalled();
  });
});

describe("append-only guard", () => {
  const where = { workspaceId: "w" };

  it.each(["update", "updateMany", "updateManyAndReturn", "delete", "deleteMany", "upsert"])(
    "refuses %s",
    (operation) => {
      expect(() =>
        assertTenantScoped("ActivityEntry", operation, {
          where,
          data: { newValue: "x" },
        }),
      ).toThrow(TenantGuardError);
    },
  );

  it("allows adding and reading", () => {
    expect(() =>
      assertTenantScoped("ActivityEntry", "createMany", { data: [where] }),
    ).not.toThrow();
    expect(() =>
      assertTenantScoped("ActivityEntry", "findMany", { where }),
    ).not.toThrow();
  });
});
