"use client";

// What the shell was rendered with, for the pages inside it. A layout does not
// run again on client-side navigation, so the shell can fall out of date.
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { AREAS, type AreaId, type NavItem } from "@/server/policy/areas";

interface Shell {
  /** The membership whose name and workspace the header shows. */
  identity: string;
  workspaceName: string;
  items: NavItem[];
}

export const ShellContext = createContext<Shell | null>(null);

/** The workspace as the header names it, or "your workspace". */
export const useWorkspaceName = (): string =>
  useContext(ShellContext)?.workspaceName ?? "your workspace";

/** The area's name for this viewer, as the navigation has it. */
export function useAreaLabel(area: AreaId): string {
  const shell = useContext(ShellContext);
  return shell?.items.find((item) => item.id === area)?.label ?? AREAS[area].label;
}

/**
 * Shows a page only inside the shell of the person it was rendered for. If the
 * session now belongs to someone else, the whole document is loaded again.
 */
export function SameViewer({
  identity,
  children,
}: {
  identity: string;
  children: ReactNode;
}) {
  const shell = useContext(ShellContext);
  const changed = shell !== null && shell.identity !== identity;
  useEffect(() => {
    if (changed) window.location.reload();
  }, [changed]);
  return changed ? null : children;
}
