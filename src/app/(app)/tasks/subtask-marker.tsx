// What a task row, a My Work row and a Kanban card say of subtasks (E08 S64):
// "Subtask of T-142" under a subtask's title (a link to the parent) and "1 of 3
// subtasks done" under a parent's. Both are text, never colour alone.
import Link from "next/link";
import { cardWords, markerWords, rowWords } from "@/lib/subtasks";

const Arrow = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M5 4v8a3 3 0 0 0 3 3h11" />
    <path d="m15 11 4 4-4 4" />
  </svg>
);

export function SubtaskMarker({
  parentKey,
  title,
}: {
  parentKey: string;
  /** The parent's title, on the subtask's own page; null if it may not be seen. */
  title?: string | null;
}) {
  return (
    <Link className="submarker" href={`/tasks/${parentKey}`} draggable={false}>
      <Arrow />
      {markerWords(parentKey)}
      {title && `: ${title}`}
    </Link>
  );
}

export function SubtaskProgress({
  subtasks,
  short = false,
}: {
  subtasks: { done: number; total: number };
  /** "1 of 3 subtasks", as a Kanban card has it. */
  short?: boolean;
}) {
  const words = short ? cardWords(subtasks) : rowWords(subtasks);
  return words ? <span className="sprog">{words}</span> : null;
}
