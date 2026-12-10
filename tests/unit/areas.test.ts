import { describe, expect, it } from "vitest";
import {
  AREAS,
  canOpen,
  isWithin,
  navigationFor,
  type AreaId,
} from "../../src/server/policy/areas";
import { ROLES, type Role } from "../../src/server/policy/permissions";

const EXPECTED: Record<Role, string[]> = {
  ADMIN: ["My Work", "Tasks", "Projects", "Clients", "People", "Settings"],
  MANAGER: ["My Work", "Tasks", "Projects", "Clients"],
  MEMBER: ["My Work", "Tasks", "Projects", "Clients"],
  // A client user has the portal instead (S30).
  CLIENT: [],
  GUEST: ["My Work", "Tasks"],
};

describe("navigation per role", () => {
  it.each(ROLES)("%s sees only permitted areas, in order", (role) => {
    const items = navigationFor(role);
    expect(items.map((item) => item.label)).toEqual(EXPECTED[role]);
    for (const item of items) expect(item.href).toBe(AREAS[item.id].href);
  });

  it.each(ROLES)("lists for %s exactly what it may open", (role) => {
    const open = (Object.keys(AREAS) as AreaId[]).filter((area) =>
      canOpen(role, area),
    );
    expect(navigationFor(role).map((item) => item.id)).toEqual(open);
  });

  it("denies an unknown role or area, Home included", () => {
    expect(navigationFor("OWNER" as Role)).toEqual([]);
    expect(canOpen(undefined as unknown as Role, "home")).toBe(false);
    expect(canOpen("ADMIN", "billing" as AreaId)).toBe(false);
    expect(canOpen("ADMIN", "toString" as AreaId)).toBe(false);
  });

  it("matches an area and what is inside it, not look-alikes", () => {
    expect(isWithin("/clients", "/clients")).toBe(true);
    expect(isWithin("/clients/1", "/clients")).toBe(true);
    expect(isWithin("/clients-old", "/clients")).toBe(false);
  });
});
