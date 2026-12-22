---
id: S109
epic: E02
title: Remove duplicated blocks in globals.css and flag repeated top-level selectors
status: done
ui: false
size: S
depends_on: []
mockup: ""
---

## User story
As a developer, I want each top-level selector to appear once in `globals.css`, so that an edit to a rule takes effect and is not silently overridden by a second copy further down.

## Acceptance criteria
- **Given** `globals.css` **When** a rule was written twice **Then** only one copy is left, as far as that is provably neutral, and the file is shorter.
- **Given** the old and the new file **When** they are compared **Then** every (at-rule context, selector) pair has the same final value for every property, and the remaining rules keep their order.
- **Given** a top-level selector that is repeated **When** the unit tests run **Then** they fail and name the selector and both lines.
- **Given** a repeat that cannot be removed safely **When** it is on the test's short list **Then** it is accepted, and the test fails once it is no longer repeated.

## Notes
- Nothing may change on screen. An earlier declaration is removed only when a later rule with the same selector in the same context sets the same property or a shorthand that covers it. The later copy already won everywhere, so its values stay even where the earlier copy looks like the intended one.
- Selectors that differ only in spacing (`.a > .b` and `.a>.b`) are the same selector, and so are `@media (max-width: 760px)` and `@media (max-width:760px)`. The media rules of the duplicated block (lines 611 to 1525 of the old file) were removed on that basis, against a later rule with the same query and selector.
- Merged into one rule: `.empty`, `textarea`, `.static`, `.pill`, `.listbox li`, `.main .col.badrop .droptext`. Each moved declaration passes no rule of equal specificity that gives the same property a different value.
- Still repeated, listed in the test: `.drawer`, `.skel`, `.dmore a`. Merging them would pass rules of equal specificity with other values, so it is safe only as long as the markup never combines those classes.
- Out of scope: repeats inside `@media` elsewhere in the file (`.matrix th,.matrix td`, `.row`, `.tasks tr`, `.imp-bottom .btn`), and mockup-only rules (`.phone`, `.stack`, `.screen`).
- For a separate decision: the old first `.shell` rule asked for `min-height: 100dvh`, but the later copy (`440px`, and `560px` on a narrow screen) was the one in effect. This story keeps that behaviour.

## Test plan
- Unit: `tests/unit/globals-css.test.ts` checks `globals.css` and the check itself (message, spacing, comments, at-rules, stale list entries).
- One-off proof outside the repo: a postcss script compares the old and the new file (final values per pair, rule order, order of winning declarations at equal specificity, at-rules).
- E2E: none; no behaviour changes.
