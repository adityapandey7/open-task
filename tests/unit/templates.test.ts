import { describe, expect, it } from "vitest";
import {
  checkTemplate,
  findTemplate,
  needsClient,
  TEMPLATE_LIMITS,
  TEMPLATES,
  type TemplateDefinition,
} from "../../src/lib/templates";
import { TEST_TEMPLATE } from "../support/test-template";

const with_ = (changes: Partial<TemplateDefinition>): TemplateDefinition => ({
  ...TEST_TEMPLATE,
  ...changes,
});

describe("checkTemplate", () => {
  it("accepts the test template and every template the code ships", () => {
    expect(checkTemplate(TEST_TEMPLATE)).toEqual([]);
    for (const template of TEMPLATES) expect(checkTemplate(template)).toEqual([]);
  });

  it("refuses a bad id, version and name", () => {
    expect(checkTemplate(with_({ id: "Bad Id" })).join()).toMatch(/id/);
    expect(checkTemplate(with_({ version: 0 })).join()).toMatch(/version/);
    expect(checkTemplate(with_({ name: " " })).join()).toMatch(/name/);
  });

  it("refuses duplicates ignoring case, in every list", () => {
    const problems = checkTemplate(
      with_({
        statuses: [
          { name: "Same", category: "ACTIVE" },
          { name: "SAME", category: "DONE" },
        ],
        projects: ["Alpha", "alpha"],
        fields: [
          { name: "Dup", type: "TEXT" },
          { name: "dup", type: "NUMBER" },
        ],
        tasks: [
          { title: "T", project: "Alpha", checklist: [] },
          { title: "t", project: "Alpha", checklist: [] },
        ],
      }),
    ).join("\n");
    expect(problems).toMatch(/status "SAME"/);
    expect(problems).toMatch(/project "alpha"/);
    expect(problems).toMatch(/field "dup"/);
    expect(problems).toMatch(/starter task/);
  });

  it("refuses invalid fields, tasks and steps", () => {
    const problems = checkTemplate(
      with_({
        fields: [
          { name: "", type: "TEXT" },
          { name: "Choice", type: "DROPDOWN", options: [] },
          { name: "Plain", type: "TEXT", options: ["x"] },
        ],
        tasks: [
          { title: "", project: "Test project one", checklist: [] },
          { title: "Lost", project: "Nowhere", checklist: [""] },
        ],
      }),
    ).join("\n");
    expect(problems).toMatch(/field ""/);
    expect(problems).toMatch(/field "Choice"/);
    expect(problems).toMatch(/only a dropdown field has options/);
    expect(problems).toMatch(/valid task title/);
    expect(problems).toMatch(/names a project the template lacks/);
    expect(problems).toMatch(/invalid step/);
  });

  it("refuses more than the limits", () => {
    const many = Array.from({ length: TEMPLATE_LIMITS.statuses + 1 }, (_, i) => ({
      name: `Status ${i}`,
      category: "ACTIVE" as const,
    }));
    expect(checkTemplate(with_({ statuses: many })).join()).toMatch(/at most 6 statuses/);
    const steps = Array.from({ length: 51 }, (_, i) => `Step ${i}`);
    expect(
      checkTemplate(
        with_({
          tasks: [{ title: "Long", project: "Test project one", checklist: steps }],
        }),
      ).join(),
    ).toMatch(/too many checklist items/);
  });
});

describe("findTemplate and needsClient", () => {
  it("finds by id in the registry given, else null", () => {
    expect(findTemplate("test-template", [TEST_TEMPLATE])).toBe(TEST_TEMPLATE);
    expect(findTemplate("nope", [TEST_TEMPLATE])).toBeNull();
    expect(findTemplate(42, [TEST_TEMPLATE])).toBeNull();
  });

  it("needs a client only when it has projects", () => {
    expect(needsClient(TEST_TEMPLATE)).toBe(true);
    expect(needsClient(with_({ projects: [], tasks: [] }))).toBe(false);
  });
});
