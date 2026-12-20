// The Marketing agency template (E09 S72). Contents accepted in the E09 plan
// ("Template contents (accepted)"). Raise `version` whenever they change.
import type { TemplateDefinition } from "./index";

export const MARKETING_TEMPLATE: TemplateDefinition = {
  id: "marketing-agency",
  version: 1,
  name: "Marketing agency",
  description:
    "Content calendars, campaigns and monthly reporting for social, email and blog work.",
  statuses: [
    { name: "Briefing", category: "NOT_STARTED" },
    { name: "Awaiting assets", category: "WAITING" },
    { name: "Scheduled", category: "ACTIVE" },
    { name: "Published", category: "DONE" },
  ],
  projects: ["Monthly social media", "Campaign launch"],
  fields: [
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
  ],
  tasks: [
    {
      title: "Publish a post",
      project: "Monthly social media",
      checklist: [
        "Copy approved",
        "Assets attached",
        "Hashtags and links checked",
        "Client approval received",
        "Scheduled",
        "Results noted after 7 days",
      ],
    },
    {
      title: "Monthly report",
      project: "Campaign launch",
      checklist: [
        "Pull analytics",
        "Write highlights",
        "Add next-month plan",
        "Review",
        "Send to client",
      ],
    },
  ],
};
