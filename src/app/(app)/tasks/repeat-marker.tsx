// The "Repeats weekly" marker of a task a recurrence rule made (E08 S66 mockup 17):
// a link to the rule (or plain text where the viewer may not open it), in a task
// row, a My Work row, a Kanban card and the task page. A stopped rule's tasks say
// "Repeated weekly, stopped" in grey. Text, never colour alone.
import Link from "next/link";

const Arrows = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M17 2l4 4-4 4" />
    <path d="M3 11V9a3 3 0 0 1 3-3h15" />
    <path d="M7 22l-4-4 4-4" />
    <path d="M21 13v2a3 3 0 0 1-3 3H3" />
  </svg>
);

export function RepeatMarker({
  repeat,
}: {
  repeat: { ruleId: string; words: string; stopped: boolean; linked: boolean };
}) {
  const className = repeat.stopped ? "rcmarker stopped" : "rcmarker";
  return repeat.linked ? (
    <Link className={className} href={`/recurring/${repeat.ruleId}`} draggable={false}>
      <Arrows />
      {repeat.words}
    </Link>
  ) : (
    <span className={className}>
      <Arrows />
      {repeat.words}
    </span>
  );
}
