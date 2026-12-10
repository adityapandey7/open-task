# Mockup guidelines

- One self-contained static HTML file per story: `docs/epics/E##-slug/mockups/S##-slug.html` (inline CSS, no build step, no network).
- Cover every key state, each in its own labelled section: default, empty, loading, error, success; plus any modal/hover/focus state named in the acceptance criteria.
- Responsive: must look right at 1280px and 390px wide. Use CSS media queries.
- Use realistic copy and data, not lorem ipsum. Use semantic HTML (buttons, labels, headings) so it maps cleanly to components.
- Reuse the visual language of earlier approved mockups (colors, spacing, type) — define tokens as CSS variables at the top.
- Render screenshots with Playwright to `docs/epics/E##-slug/mockups/S##-slug-desktop.png` and `-mobile.png`, and show the user the file paths.
- Keep each PNG readable: no image taller than about 4,000px. For a long sheet, also save one PNG per state or per section (`S##-slug-<state>-desktop.png`), so visual QA can compare against the image and not only the HTML source.
- Approval: ask the user explicitly (approve / request changes). Only on approval set story `status: mockup-approved`.
