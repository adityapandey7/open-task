// Any address no other page claims, so that "Page not found" keeps the shell.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireViewer } from "@/server/auth/viewer";

export const metadata: Metadata = {
  title: "Page not found - Open Task",
};

export default function MissingPage() {
  return (
    <Suspense>
      <Missing />
    </Suspense>
  );
}

async function Missing(): Promise<never> {
  await requireViewer();
  notFound();
}
