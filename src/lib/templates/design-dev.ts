// The Design/Development agency template (E09 S73). Contents accepted in the
// E09 plan ("Template contents (accepted)"). Raise `version` whenever they change.
import type { TemplateDefinition } from "./index";

export const DESIGN_DEV_TEMPLATE: TemplateDefinition = {
  id: "design-dev-agency",
  version: 1,
  name: "Design/Development agency",
  description:
    "Website, brand and product builds with design handoff, QA and release steps.",
  statuses: [
    { name: "Backlog", category: "NOT_STARTED" },
    { name: "In QA", category: "ACTIVE" },
    { name: "Blocked", category: "WAITING" },
    { name: "Released", category: "DONE" },
  ],
  projects: ["Website build", "Brand and design system"],
  fields: [
    {
      name: "Work type",
      type: "DROPDOWN",
      options: ["Design", "Frontend", "Backend", "Content", "Bug"],
    },
    { name: "Estimate in hours", type: "NUMBER" },
    { name: "Environment", type: "DROPDOWN", options: ["Staging", "Production"] },
    { name: "Release date", type: "DATE" },
  ],
  tasks: [
    {
      title: "Design handoff",
      project: "Website build",
      checklist: [
        "Final files exported",
        "Specs and fonts noted",
        "Components named",
        "Client signed off",
        "Shared with developers",
      ],
    },
    {
      title: "Release checklist",
      project: "Brand and design system",
      checklist: [
        "Tests pass",
        "Staging checked on phone and desktop",
        "Backup taken",
        "Deployed",
        "Smoke test",
        "Client told",
      ],
    },
  ],
};
