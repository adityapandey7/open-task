// E09 S72 and S73: the two launch templates match the accepted contents and obey
// the engine's rules. Idempotent apply is covered by S70's tests.
import { describe, expect, it } from "vitest";
import { CHECKLIST_MAX_ITEMS } from "../../src/lib/checklist";
import { MAX_FIELDS, nameKey } from "../../src/lib/custom-fields";
import { MAX_STATUSES } from "../../src/lib/status";
import {
  checkTemplate,
  findTemplate,
  needsClient,
  TEMPLATE_LIMITS,
  TEMPLATES,
} from "../../src/lib/templates";
import { DESIGN_DEV_TEMPLATE } from "../../src/lib/templates/design-dev";
import { MARKETING_TEMPLATE } from "../../src/lib/templates/marketing";
import {
  countsText,
  includesFields,
  statusPlan,
} from "../../src/lib/templates/setup";

const DEFAULT_STATUS_COUNT = 7;

const unique = (names: readonly string[]) =>
  new Set(names.map(nameKey)).size === names.length;

describe("the launch templates are registered", () => {
  it("offers exactly the two, found by id", () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual(["marketing-agency", "design-dev-agency"]);
    expect(findTemplate("marketing-agency")).toBe(MARKETING_TEMPLATE);
    expect(findTemplate("design-dev-agency")).toBe(DESIGN_DEV_TEMPLATE);
  });
});

describe.each([
  ["Marketing agency", MARKETING_TEMPLATE],
  ["Design/Development agency", DESIGN_DEV_TEMPLATE],
])("%s", (name, template) => {
  it("is valid and versioned", () => {
    expect(template.name).toBe(name);
    expect(checkTemplate(template)).toEqual([]);
    expect(template.version).toBeGreaterThanOrEqual(1);
  });

  it("adds 4 statuses to the 7 defaults and stays within 20", () => {
    expect(template.statuses).toHaveLength(4);
    expect(template.statuses.length).toBeLessThanOrEqual(TEMPLATE_LIMITS.statuses);
    expect(DEFAULT_STATUS_COUNT + template.statuses.length).toBeLessThanOrEqual(MAX_STATUSES);
    expect(statusPlan(template, Array.from({ length: 7 }, (_, i) => `Default ${i}`)).text).toBe(
      "adds 4, 11 of 20 in total",
    );
    expect(unique(template.statuses.map((s) => s.name))).toBe(true);
    expect(template.statuses.map((s) => s.category)).toEqual([
      "NOT_STARTED",
      expect.stringMatching(/^(ACTIVE|WAITING)$/),
      expect.stringMatching(/^(ACTIVE|WAITING)$/),
      "DONE",
    ]);
  });

  it("has 2 projects, 4 fields and 2 starter tasks with unique names", () => {
    expect(template.projects).toHaveLength(2);
    expect(template.fields).toHaveLength(4);
    expect(template.fields.length).toBeLessThanOrEqual(MAX_FIELDS);
    expect(template.tasks).toHaveLength(2);
    expect(unique(template.projects)).toBe(true);
    expect(unique(template.fields.map((f) => f.name))).toBe(true);
    expect(unique(template.tasks.map((t) => t.title))).toBe(true);
    // One starter task per project.
    expect(template.tasks.map((t) => t.project).sort()).toEqual([...template.projects].sort());
  });

  it("gives dropdown fields unique options and no other field any", () => {
    for (const field of template.fields) {
      if (field.type === "DROPDOWN") {
        expect(field.options?.length).toBeGreaterThanOrEqual(2);
        expect(unique(field.options ?? [])).toBe(true);
      } else {
        expect(field.options).toBeUndefined();
      }
    }
  });

  it("keeps every SOP within the checklist limits, with unique steps", () => {
    for (const task of template.tasks) {
      expect(task.checklist.length).toBeGreaterThan(0);
      expect(task.checklist.length).toBeLessThanOrEqual(CHECKLIST_MAX_ITEMS);
      expect(unique(task.checklist)).toBe(true);
    }
  });

  it("needs a client, includes fields and reads as the mockup says", () => {
    expect(needsClient(template)).toBe(true);
    expect(includesFields(template)).toBe(true);
    expect(countsText(template)).toBe("4 statuses, 2 projects, 4 fields, 2 checklists");
    expect(template.description?.length).toBeGreaterThan(0);
  });
});

describe("Marketing agency contents (plan, accepted)", () => {
  it("matches the plan", () => {
    expect(MARKETING_TEMPLATE.statuses).toEqual([
      { name: "Briefing", category: "NOT_STARTED" },
      { name: "Awaiting assets", category: "WAITING" },
      { name: "Scheduled", category: "ACTIVE" },
      { name: "Published", category: "DONE" },
    ]);
    expect(MARKETING_TEMPLATE.projects).toEqual(["Monthly social media", "Campaign launch"]);
    expect(MARKETING_TEMPLATE.fields).toEqual([
      {
        name: "Channel",
        type: "DROPDOWN",
        options: ["Instagram", "LinkedIn", "Facebook", "YouTube", "Email", "Blog"],
      },
      {
        name: "Content type",
        type: "DROPDOWN",
        options: ["Post", "Reel", "Story", "Article", "Ad", "Newsletter"],
      },
      { name: "Campaign", type: "TEXT" },
      { name: "Publish date", type: "DATE" },
    ]);
    expect(MARKETING_TEMPLATE.tasks.map((t) => [t.title, t.checklist.length])).toEqual([
      ["Publish a post", 6],
      ["Monthly report", 5],
    ]);
  });
});

describe("Design/Development agency contents (plan, accepted)", () => {
  it("matches the plan", () => {
    expect(DESIGN_DEV_TEMPLATE.statuses).toEqual([
      { name: "Backlog", category: "NOT_STARTED" },
      { name: "In QA", category: "ACTIVE" },
      { name: "Blocked", category: "WAITING" },
      { name: "Released", category: "DONE" },
    ]);
    expect(DESIGN_DEV_TEMPLATE.projects).toEqual(["Website build", "Brand and design system"]);
    expect(DESIGN_DEV_TEMPLATE.fields).toEqual([
      {
        name: "Work type",
        type: "DROPDOWN",
        options: ["Design", "Frontend", "Backend", "Content", "Bug"],
      },
      { name: "Estimate in hours", type: "NUMBER" },
      { name: "Environment", type: "DROPDOWN", options: ["Staging", "Production"] },
      { name: "Release date", type: "DATE" },
    ]);
    expect(DESIGN_DEV_TEMPLATE.tasks.map((t) => [t.title, t.checklist.length])).toEqual([
      ["Design handoff", 5],
      ["Release checklist", 6],
    ]);
  });
});

describe("the two templates together", () => {
  it("share no ids, status, project or field names, and fit in one workspace together", () => {
    expect(MARKETING_TEMPLATE.id).not.toBe(DESIGN_DEV_TEMPLATE.id);
    const both = [MARKETING_TEMPLATE, DESIGN_DEV_TEMPLATE];
    expect(unique(both.flatMap((t) => t.statuses.map((s) => s.name)))).toBe(true);
    expect(unique(both.flatMap((t) => t.projects))).toBe(true);
    expect(unique(both.flatMap((t) => t.fields.map((f) => f.name)))).toBe(true);
    expect(
      DEFAULT_STATUS_COUNT + both.reduce((sum, t) => sum + t.statuses.length, 0),
    ).toBeLessThanOrEqual(MAX_STATUSES);
    expect(both.reduce((sum, t) => sum + t.fields.length, 0)).toBeLessThanOrEqual(MAX_FIELDS);
  });
});
