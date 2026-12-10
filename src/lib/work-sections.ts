// The sections of My Work below Today and Upcoming (S26), and who has which.
// Pure.

export const WORK_SECTIONS = ["waiting", "review", "assigned"] as const;
export type WorkSectionId = (typeof WORK_SECTIONS)[number];

export const WORK_SECTION_TITLES: Record<WorkSectionId, string> = {
  waiting: "Waiting on others",
  review: "To review",
  assigned: "Assigned by me",
};

/** In the order they are shown. A section a role cannot have is left out. */
export function sectionsFor(role: string): WorkSectionId[] {
  switch (role) {
    case "ADMIN":
    case "MANAGER":
      return [...WORK_SECTIONS];
    case "MEMBER":
    case "GUEST":
      return ["waiting"];
    default:
      return [];
  }
}
