"use client";

// Client-side navigation keeps earlier screens in the page, where Back restores
// them without asking the server. A document that has shown a signed-in screen
// must therefore be thrown away when it ends up at sign-in.
import { useEffect } from "react";

// One per document: a full load starts it afresh.
let shownSignedIn = false;

export function useSignedInDocument() {
  useEffect(() => {
    shownSignedIn = true;
  }, []);
}

export function DiscardSignedInDocument() {
  useEffect(() => {
    if (shownSignedIn) window.location.reload();
  }, []);
  return null;
}
