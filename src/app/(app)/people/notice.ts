/** What happened, shown above the list. */
export interface Notice {
  tone: "info" | "danger" | "warning";
  title: string;
  text?: string;
}
