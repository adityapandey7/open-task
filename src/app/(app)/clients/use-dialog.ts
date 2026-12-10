"use client";

import { useEffect, useState } from "react";
import type { Notice } from "../people/notice";

/** The dialog a page has open, and what it last reported. */
export function useDialog<Open>() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [open, setOpen] = useState<Open | null>(null);

  // The page is kept while another is shown; come back to it clean.
  useEffect(
    () => () => {
      setNotice(null);
      setOpen(null);
    },
    [],
  );

  return {
    notice,
    open,
    show(next: Open) {
      setNotice(null);
      setOpen(next);
    },
    onNotice: setNotice,
    onClose: () => setOpen(null),
  };
}
