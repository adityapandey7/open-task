import { describe, expect, it } from "vitest";
import { canOpen } from "../../src/server/policy/areas";
import { ROLES, scopeFor } from "../../src/server/policy/permissions";
import {
  advancedModeOn,
  keptSentence,
  modeOf,
  NO_DATA,
  viewsSentence,
} from "../../src/lib/workspace-mode";

describe("advancedModeOn", () => {
  it("is Simple by default and Advanced only for a true flag", () => {
    expect(advancedModeOn({ advancedMode: false })).toBe(false);
    expect(advancedModeOn({ advancedMode: true })).toBe(true);
    expect(modeOf({ advancedMode: false })).toBe("simple");
    expect(modeOf({ advancedMode: true })).toBe("advanced");
  });

  it("does not take a truthy look-alike for Advanced", () => {
    for (const value of ["true", 1, {}, null, undefined]) {
      expect(advancedModeOn({ advancedMode: value as boolean })).toBe(false);
    }
  });
});

describe("who may change the mode", () => {
  it("is the right that opens Settings: Admin only", () => {
    for (const role of ROLES) {
      const allowed = role === "ADMIN";
      expect(scopeFor(role, "settings.manage") !== "none", role).toBe(allowed);
      expect(canOpen(role, "settings"), role).toBe(allowed);
    }
  });
});

describe("the switch-back wording", () => {
  it("says only that nothing is deleted while no field exists", () => {
    expect(keptSentence(NO_DATA)).toBe(
      "Nothing is deleted. Turn Advanced back on at any time.",
    );
    expect(viewsSentence(0)).toBeNull();
  });

  it("counts definitions, values and tasks once there are some", () => {
    expect(
      keptSentence({ fields: 4, values: 138, tasks: 57, views: 1 }),
    ).toBe(
      "Your 4 field definitions and 138 values on 57 tasks stay saved. Turn Advanced back on and they all reappear.",
    );
    expect(keptSentence({ fields: 1, values: 1, tasks: 1, views: 0 })).toContain(
      "Your 1 field definition and 1 value on 1 task stay saved.",
    );
  });

  it("names saved views that use a custom field filter", () => {
    expect(viewsSentence(1)).toBe(
      "1 saved view uses a custom field filter; it will ignore that filter and say so.",
    );
    expect(viewsSentence(3)).toContain("3 saved views use a custom field filter");
  });
});
