"use client";

import { useEffect, useRef } from "react";

/**
 * For a list whose rows leave it. Call the returned function when a control on
 * a row is used; if that control is gone afterwards and nothing has the focus,
 * the page area gets it, where "Skip to content" also goes (S104).
 */
export function useLostFocus(): () => void {
  const from = useRef<Element | null>(null);
  // After every change: the row and the dialog do not go in a fixed order.
  useEffect(() => {
    if (!from.current || from.current.isConnected) return;
    const now = document.activeElement;
    if (now && now !== document.body) {
      // A dialog still holds it; anything else means the person has moved on.
      if (!now.closest("dialog")) from.current = null;
      return;
    }
    from.current = null;
    document.getElementById("content")?.focus();
  });
  return () => {
    from.current = document.activeElement;
  };
}
