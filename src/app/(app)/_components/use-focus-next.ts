"use client";

import { useEffect, useRef } from "react";

type Find = () => HTMLElement | null | undefined;

/**
 * Focus for a control that the change being made brings back: the returned
 * function says which, and it gets the focus once it is drawn and can be used.
 * Waiting for the next frame is not enough, because React may draw the answer of
 * the server later than that (S127).
 */
export function useFocusNext(): (find: Find) => void {
  const wanted = useRef<Find | null>(null);
  useEffect(() => {
    const control = wanted.current?.();
    if (!control || control.matches(":disabled")) return;
    wanted.current = null;
    control.focus();
  });
  return (find) => {
    wanted.current = find;
  };
}
