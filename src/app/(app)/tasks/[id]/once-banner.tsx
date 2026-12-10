"use client";

import { useEffect } from "react";
import { NoticeBanner } from "../../_components/notice-banner";

/** Said once: a reload or a shared address does not say it again. */
export function OnceBanner({ title, text }: { title: string; text: string }) {
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  return <NoticeBanner notice={{ tone: "info", title, text }} />;
}
