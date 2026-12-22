// The small icons that stand beside a state's words, so that it is never told by
// colour alone. The words say it all: each is hidden from a screen reader.

const drawn = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/** A circled "!": a field's error, a reason, a filter that cannot be used. */
export const AlertIcon = () => (
  <svg {...drawn} strokeWidth="2">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v6M12 16.5v.5" />
  </svg>
);

/** A triangle with "!": something was refused, skipped or not confirmed. */
export const WarnIcon = () => (
  <svg {...drawn} strokeWidth="2.2">
    <path d="M12 3 2 21h20L12 3Z" />
    <path d="M12 10v5M12 18h.01" />
  </svg>
);

/** A circled "i": worth knowing, nothing to do. */
export const InfoIcon = () => (
  <svg {...drawn} strokeWidth="2">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 8h.01" />
  </svg>
);

/** A box: a field that is archived. */
export const ArchiveIcon = () => (
  <svg {...drawn} strokeWidth="2">
    <rect x="3" y="4" width="18" height="4" rx="1" />
    <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" />
  </svg>
);

/** A tick: it was done. */
export const TickIcon = () => (
  <svg {...drawn} strokeWidth="3">
    <path d="m5 12.5 4.5 4.5L19 7" />
  </svg>
);
