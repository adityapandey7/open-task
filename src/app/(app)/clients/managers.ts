/** A client's Managers as shown on screen. */
export const managersOf = ({ managers }: { managers: { name: string }[] }) =>
  managers.length > 0
    ? managers.map((manager) => manager.name).join(", ")
    : "No Manager assigned";
