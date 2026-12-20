// The areas of the app and who may open each. Navigation and the server's
// refusal both come from here, so they cannot disagree. Pure: no I/O.
import { ROLES, scopeFor, type Action, type Role } from "./permissions";

interface Area {
  href: string;
  label: string;
  /** Needed to open the area; null means any signed-in user. */
  action: Action | null;
}

// In navigation order.
export const AREAS = {
  home: { href: "/home", label: "My Work", action: null },
  dashboard: {
    href: "/dashboard",
    label: "Dashboard",
    action: "dashboard.view",
  },
  tasks: { href: "/tasks", label: "Tasks", action: "task.view" },
  // Every staff role may read rules (which ones, record by record, is for the
  // server); only Admin and the client's Manager change them (E08 S66).
  recurring: { href: "/recurring", label: "Recurring", action: null },
  projects: { href: "/projects", label: "Projects", action: "project.view" },
  clients: { href: "/clients", label: "Clients", action: "client.view" },
  // Settings / Import tasks (E09 S74). Here as well as on the Settings index,
  // because a Manager, who may import, has no Settings. Before "settings" so
  // that the page inside it belongs to this area.
  import: { href: "/settings/import", label: "Import", action: "import.manage" },
  people: { href: "/people", label: "People", action: "users.manage" },
  settings: { href: "/settings", label: "Settings", action: "settings.manage" },
} as const satisfies Record<string, Area>;

export type AreaId = keyof typeof AREAS;

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  MEMBER: "Member",
  CLIENT: "Client",
  GUEST: "Guest",
};

/**
 * Whether the role has anything at all in the area. Which records it may see
 * there is still for `can` to decide, record by record.
 */
export function canOpen(role: Role, area: AreaId): boolean {
  if (!ROLES.includes(role) || !Object.hasOwn(AREAS, area)) return false;
  // These are the team's areas. A client user has the portal instead.
  if (role === "CLIENT") return false;
  const { action } = AREAS[area];
  return action === null || scopeFor(role, action) !== "none";
}

export interface NavItem {
  id: AreaId;
  href: string;
  label: string;
}

export function navigationFor(role: Role): NavItem[] {
  return (Object.keys(AREAS) as AreaId[])
    .filter((id) => canOpen(role, id))
    .map((id) => ({ id, href: AREAS[id].href, label: AREAS[id].label }));
}

/** The client portal's own navigation: nothing of the team's is in it. */
export const PORTAL_AREAS = [
  { id: "home", href: "/portal", label: "Home" },
  { id: "projects", href: "/portal/projects", label: "Projects" },
  { id: "approvals", href: "/portal/approvals", label: "Approvals" },
  { id: "activity", href: "/portal/activity", label: "Activity" },
] as const;

export type PortalAreaId = (typeof PORTAL_AREAS)[number]["id"];

/**
 * A link beside the account in the portal header (and under the menu's links),
 * not a navigation tab (S32). Shown to anyone who may invite colleagues.
 */
export const PORTAL_TEAM = {
  href: "/portal/people",
  label: "Your team",
} as const;

/**
 * "My profile" (S40): a link beside the account in the header (in the menu
 * drawer on phones), for every signed-in user. Not an area and not in the
 * sidebar, which holds work areas.
 */
export const STAFF_PROFILE = { href: "/profile", label: "My profile" } as const;
export const PORTAL_PROFILE = {
  href: "/portal/profile",
  label: "My profile",
} as const;

/** Whether `pathname` is the area at `href` or something inside it. */
export function isWithin(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
