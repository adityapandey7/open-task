// A small template that only tests use (E09 S70), so that edits to the launch
// templates (S72, S73) never break the engine's tests.
import type { TemplateDefinition } from "../../src/lib/templates";

export const TEST_TEMPLATE: TemplateDefinition = {
  id: "test-template",
  version: 1,
  name: "Test template",
  description: "A small setup for tests: two statuses, two projects, two fields.",
  statuses: [
    { name: "Test briefing", category: "NOT_STARTED" },
    { name: "Test shipped", category: "DONE" },
  ],
  projects: ["Test project one", "Test project two"],
  fields: [
    { name: "Test channel", type: "DROPDOWN", options: ["Email", "Blog"] },
    { name: "Test note", type: "TEXT" },
  ],
  tasks: [
    {
      title: "Test starter",
      project: "Test project one",
      checklist: ["First step", "Second step", "Third step"],
    },
  ],
};

/** The same template with no custom fields. */
export const TEST_TEMPLATE_NO_FIELDS: TemplateDefinition = {
  ...TEST_TEMPLATE,
  id: "test-template-plain",
  name: "Test template plain",
  description: "The same setup with no custom fields.",
  fields: [],
};
