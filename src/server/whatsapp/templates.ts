// What WhatsApp messages say when they are really sent (E11 S98). Outside the 24
// hours after a person's own message, Meta delivers only templates it approved
// before. The ones below must exist in WhatsApp Manager with exactly this name,
// language, category and body, or Meta refuses the message. Changing a text here
// means changing it there first. The words are those of the approved mockups
// (S42, S46, S60, S61, S62, S87), as far as Meta's rules allow:
// - a body may not start or end with a parameter, so a request starts with
//   "Approval request from" and nothing ends with its link;
// - the name of the workspace is not at the top of the team's messages: the chat
//   already carries the business's name.
// One line is not theirs: "Replies to this message are not read." stopped being true
// with S88, so the team's messages end with why they came, as the emails do.
// https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review
import { shorten } from "../../lib/instant-message";
import { photoReplyText, TASK_ID_ASK_TEXT } from "../../lib/whatsapp-reply";
import type { WhatsAppTemplate } from "./provider";

type Params = Record<string, string>;

/** Free text: only ever an answer, inside the 24 hours the person's message opened. */
type Answer = "task_id_request" | "photo_not_added";
export type MetaTemplateName = Exclude<WhatsAppTemplate, Answer>;

export interface MetaTemplate {
  /** The text as it is entered at Meta, with its numbered parameters. */
  body: string;
  /** What fills {{1}}, {{2}} and so on, from the message's own values. */
  values: (params: Params) => (string | undefined)[];
  /** An example of each, which Meta asks for. */
  samples: string[];
}

export const META_LANGUAGE = "en";
export const META_CATEGORY = "UTILITY";

const PROFILE = "Change these in My profile.";
const TURN_OFF = "To stop WhatsApp messages, turn them off in My profile.";

export const META_TEMPLATES: Record<MetaTemplateName, MetaTemplate> = {
  approval_request: {
    body: [
      "Approval request from {{1}}",
      'Hi {{2}}, "{{3}}" (version {{4}}) needs your approval.',
      "Review and decide:\n{{5}}",
      "This link works for {{6}} days and is only for you. Please do not forward it.",
      "To stop WhatsApp messages, turn them off in My profile in the client portal.",
    ].join("\n\n"),
    values: (p) => [p.agency, p.name, p.task, p.version, p.link, p.days],
    samples: [
      "Brightlane Studio",
      "Anita",
      "Homepage design, round 2",
      "3",
      "https://tasks.example.com/approve/9f3a5c0e7b21",
      "14",
    ],
  },
  approval_reminder: {
    body: [
      "Reminder from {{1}}",
      'Hello {{2}}, version {{3}} of "{{4}}" ({{5}}) is still waiting for your approval. You can decide here without signing in:',
      "{{6}}",
      "This link is only for you; please do not forward it. It works until {{7}}. This is the only reminder.",
    ].join("\n\n"),
    values: (p) => [p.agency, p.name, p.version, p.task, p.file, p.link, p.expires],
    samples: [
      "Brightlane Studio",
      "Anita",
      "3",
      "Homepage redesign round 2",
      "homepage-round2-v3.pdf",
      "https://tasks.example.com/approve/9f3a5c0e7b21",
      "Wed 23 Dec 2026",
    ],
  },
  task_assigned: {
    body: [
      'Hello {{1}}, {{2}} assigned you {{3}} "{{4}}" ({{5}}), {{6}}.',
      "Sign in to open it:\n{{7}}",
      `You get this because WhatsApp is on for tasks assigned to you. ${PROFILE}`,
    ].join("\n\n"),
    values: (p) => [p.name, p.actor, p.key, p.title, p.client, p.due, p.link],
    samples: [
      "Neha",
      "Priya Sharma",
      "T-245",
      "Acme homepage review",
      "Acme Retail",
      "due Fri 18 Dec",
      "https://tasks.example.com/tasks/T-245",
    ],
  },
  task_mentioned: {
    body: [
      'Hello {{1}}, {{2}} mentioned you in a comment on {{3}} "{{4}}" ({{5}}).',
      "Sign in to read it:\n{{6}}",
      `You get this because WhatsApp is on for comments that mention you. ${PROFILE}`,
    ].join("\n\n"),
    values: (p) => [p.name, p.actor, p.key, p.title, p.client, p.link],
    samples: [
      "Neha",
      "Priya Sharma",
      "T-229",
      "Clinic brochure print proof",
      "Northstar Clinics",
      "https://tasks.example.com/tasks/T-229",
    ],
  },
  approval_decided: {
    body: [
      'Hello {{1}}, {{2}} ({{3}}) {{4}} task {{5}} "{{6}}".',
      "Sign in to open it:\n{{7}}",
      `You get this because WhatsApp is on for approval decisions on tasks you own. ${PROFILE}`,
    ].join("\n\n"),
    values: (p) => [
      p.name,
      p.decider,
      p.company,
      // "approved task T-1", but "asked for changes on task T-1".
      p.outcome === "asked for changes" ? "asked for changes on" : p.outcome,
      p.key,
      p.title,
      p.link,
    ],
    samples: [
      "Neha",
      "Meera Kapoor",
      "Acme Retail",
      "approved",
      "T-247",
      "Approve menu posters for the Pune launch",
      "https://tasks.example.com/tasks/T-247",
    ],
  },
  daily_digest: {
    body: [
      "Good morning {{1}}. Today, {{2}}: {{3}} due today, {{4}} overdue, {{5}} waiting on you.",
      "Sign in to see them in My Work:\n{{6}}",
      `You get this because WhatsApp is on for the daily digest. ${PROFILE}`,
    ].join("\n\n"),
    values: (p) => [p.name, p.date, p.due, p.overdue, p.waiting, p.link],
    samples: ["Neha", "Sat 12 Dec", "3", "2", "0", "https://tasks.example.com/home"],
  },
  overdue_owner: {
    body: [
      'Hello {{1}}, {{2}} "{{3}}" ({{4}}) was due {{5}} and is not done.',
      "Sign in to open it:\n{{6}}",
      `This is the only alert you will get for this due date. ${TURN_OFF}`,
    ].join("\n\n"),
    values: (p) => [p.name, p.key, p.title, p.client, p.due, p.link],
    samples: [
      "Neha",
      "T-233",
      "Showroom launch invitation",
      "Kapoor Interiors",
      "Thu 10 Dec",
      "https://tasks.example.com/tasks/T-233",
    ],
  },
  overdue_manager: {
    body: [
      'Hello {{1}}, {{2}} "{{3}}" ({{4}}), {{5}}, has been overdue for {{6}} days.',
      "Sign in to open it:\n{{7}}",
      `This is the only escalation for this due date. ${TURN_OFF}`,
    ].join("\n\n"),
    values: (p) => [p.name, p.key, p.title, p.client, p.owner, p.days, p.link],
    samples: [
      "Rahul",
      "T-233",
      "Showroom launch invitation",
      "Kapoor Interiors",
      "owned by Neha Iyer",
      "2",
      "https://tasks.example.com/tasks/T-233",
    ],
  },
  task_due_reminder: {
    body: [
      'Hello {{1}}, {{2}} "{{3}}" ({{4}}) is due {{5}}.',
      "Reply to this message with *Done* when it is finished, or *Need 2 more days* to move the date. A photo sent as a reply is added to the task.",
      "Open it (you must sign in):\n{{6}}",
      PROFILE,
    ].join("\n\n"),
    values: (p) => [p.name, p.key, p.title, p.client, p.due, p.link],
    samples: [
      "Priya",
      "T-318",
      "Send revised quote to Northwind Traders",
      "Northwind Traders",
      "today, Tue 22 Dec",
      "https://tasks.example.com/tasks/T-318",
    ],
  },
};

/**
 * The most characters one value may have. A body has at most 1,024 in all, and a
 * task title, file name or workspace name can be much longer than it needs here.
 */
export const VALUE_MAX = 100;

/**
 * One value as Meta takes it: a single line without runs of spaces, never empty.
 * A link is never cut: it would lead nowhere.
 */
function clean(value: string | undefined): string {
  const flat = (value ?? "").replace(/\s+/g, " ").trim();
  if (flat === "") return "-";
  return /^https?:\/\/\S+$/.test(flat) ? flat : shorten(flat, VALUE_MAX);
}

/** The part of Meta's request that says what is sent: a template, or an answer as text. */
export function metaContent(template: WhatsAppTemplate, params: Params): Record<string, unknown> {
  if (template === "task_id_request" || template === "photo_not_added") {
    const body = template === "task_id_request" ? TASK_ID_ASK_TEXT : photoReplyText(params);
    return { type: "text", text: { preview_url: false, body } };
  }
  return {
    type: "template",
    template: {
      name: template,
      language: { code: META_LANGUAGE },
      components: [
        {
          type: "body",
          parameters: META_TEMPLATES[template]
            .values(params)
            .map((value) => ({ type: "text", text: clean(value) })),
        },
      ],
    },
  };
}
