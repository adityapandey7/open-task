// A status, coloured by what it means rather than by what it is called.
import type { StatusCategory } from "@/server/data";

const PILLS: Record<StatusCategory, string> = {
  NOT_STARTED: "pill",
  ACTIVE: "pill active",
  WAITING: "pill waiting",
  PARKED: "pill parked",
  DONE: "pill done",
};

export const StatusPill = ({
  status,
}: {
  status: { name: string; category: StatusCategory };
}) => <span className={PILLS[status.category]}>{status.name}</span>;
