// E09 S71: what the template picker says. Pure.
import { describe, expect, it } from "vitest";
import { MAX_STATUSES } from "../../src/lib/status";
import {
  checkTemplate,
  type TemplateDefinition,
} from "../../src/lib/templates";
import {
  clientNameProblem,
  countsText,
  includesFields,
  noticeWords,
  passesStatusCap,
  resultLines,
  statusPlan,
  templateModeKey,
  templateOfKey,
} from "../../src/lib/templates/setup";
import {
  TEST_TEMPLATE,
  TEST_TEMPLATE_NO_FIELDS,
} from "../support/test-template";

describe("the picker's words", () => {
  it("counts a template's parts, a checklist being a starter task's SOP", () => {
    expect(countsText(TEST_TEMPLATE)).toBe(
      "2 statuses, 2 projects, 2 fields, 1 checklist",
    );
    const bare: TemplateDefinition = {
      ...TEST_TEMPLATE,
      statuses: [{ name: "One", category: "ACTIVE" }],
      projects: ["P"],
      fields: [{ name: "F", type: "TEXT" }],
      tasks: [],
    };
    expect(countsText(bare)).toBe("1 status, 1 project, 1 field, 0 checklists");
  });

  it("tags a template that has custom fields", () => {
    expect(includesFields(TEST_TEMPLATE)).toBe(true);
    expect(includesFields(TEST_TEMPLATE_NO_FIELDS)).toBe(false);
  });

  it("plans the statuses: what is added and the total against the cap", () => {
    const seven = ["Not started", "In progress", "Under review", "Waiting for client", "Changes requested", "Parked", "Completed"];
    expect(statusPlan(TEST_TEMPLATE, seven)).toEqual({
      adds: 2,
      total: 9,
      text: "adds 2, 9 of 20 in total",
    });
    // A status that exists, in any letter case, is not added again.
    expect(statusPlan(TEST_TEMPLATE, ["test BRIEFING"]).adds).toBe(1);
    const eighteen = Array.from({ length: 18 }, (_, n) => `S${n}`);
    expect(passesStatusCap(TEST_TEMPLATE, eighteen)).toBe(false);
    expect(passesStatusCap(TEST_TEMPLATE, [...eighteen, "S18"])).toBe(true);
    expect(MAX_STATUSES).toBe(20);
  });

  it("checks the client name by the real client limit of 100, with the mockup's wording", () => {
    expect(clientNameProblem("Harbor Coffee Roasters")).toBeNull();
    expect(clientNameProblem("")).toBe("Enter a client name. The projects are created under it.");
    expect(clientNameProblem("   ")).toBe("Enter a client name. The projects are created under it.");
    expect(clientNameProblem("x".repeat(100))).toBeNull();
    expect(clientNameProblem("x".repeat(108))).toBe(
      "Use 100 characters or fewer. This name is 108.",
    );
  });

  it("lists what was created or kept, one line per kind, singular for one", () => {
    expect(
      resultLines({
        statuses: ["A", "B"],
        projects: ["P"],
        fields: [],
        tasks: ["T"],
      }),
    ).toEqual([
      { label: "Statuses", text: "A, B" },
      { label: "Project", text: "P" },
      { label: "Starter task", text: "T" },
    ]);
  });

  it("words the Workspace mode notice", () => {
    expect(noticeWords("Marketing agency", 4, "Meridian Studio", "Fri 18 Dec")).toEqual({
      heading: "Advanced mode was turned on.",
      text: "The Marketing agency template includes 4 custom fields, so Meridian Studio switched to Advanced on Fri 18 Dec. Nothing else changed.",
    });
    expect(noticeWords("T", 1, "S", "Fri 18 Dec").text).toContain("1 custom field,");
  });

  it("keys a template notification by its template, and reads the template back", () => {
    const key = templateModeKey("marketing-agency", "1766052000000");
    expect(key).toBe("template-mode:marketing-agency:1766052000000");
    expect(templateOfKey(key)).toBe("marketing-agency");
    expect(templateOfKey("assign:a:b:1")).toBeNull();
    expect(templateOfKey("template-mode:Bad Id:1")).toBeNull();
  });

  it("keeps the test templates valid, with a description under the limit", () => {
    expect(checkTemplate(TEST_TEMPLATE)).toEqual([]);
    expect(checkTemplate(TEST_TEMPLATE_NO_FIELDS)).toEqual([]);
    expect(
      checkTemplate({ ...TEST_TEMPLATE, description: "x".repeat(201) }),
    ).toEqual([
      "Template test-template: the description is at most 200 characters.",
    ]);
  });
});
