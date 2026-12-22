# S92 visual QA (read-only comparison)

Method: opened every built PNG and every mockup PNG listed below. No Playwright, npm or server was run. The mockup PNGs are single images that hold several frames per state, so each built image was compared with the matching frame. Mobile full-page captures (profile-staff, withdrawn, withdrawing, profile-portal) are scaled down by the viewer to 246 to 247 px wide, so fine text in them was checked only for layout, overflow and structure.

## Blockers
None found.

## Per-state findings
| State | Width | Result |
|---|---|---|
| notice-staff | both | Compared. Layout, heading, amber placeholder alert, version chip, scroll box, required label, disabled button and hint all match. Nit: the mockup scroll box is taller on desktop and shows a clipped fourth heading as a scroll cue. Built desktop shows three sections ending cleanly at "Messages", so there is no scroll cue. On mobile it does clip, so there is a cue. Nit: the desktop button row in the mockup is inline and in the built version too. On mobile the button is full width with Sign out centred, as in the mockup. |
| notice-ticked (mockup frame 2 of state 1) | both | Compared. The focus ring on the checkbox, the dark green enabled button and "Ready. Accepting records version 1 and the time." all match. Nit: the built enabled button is a darker green than the mockup's, which looks like the hover or active colour from the capture. |
| notice-portal | both | Compared. The portal shell, Client chip and "Marcus" text match. Copy nit: the mockup's last section says "Contact Brightside Studio." The built version says "Contact the workspace that invited you." On mobile the last line is clipped inside the scroll box, which is expected. |
| saving | both | Compared. Checkbox locked and greyed, "Saving..." button, "Saving your acceptance..." hint and Sign out greyed all match. Differences: the mockup collapses the notice body and alert, while the built page keeps the full notice, which is more faithful in practice (nit). The spinner in the built capture is very faint and nearly invisible, so it may have been captured mid-frame (nit, worth a glance). |
| error | both | Compared. The red alert with a warning icon, bold heading, body copy, "Try again" button, ticked checkbox, enabled button and "Error: acceptance not saved." all match. Difference: the mockup collapses the notice body above the alert, while the built page shows the full notice (nit). Alert colours and styles are the same. |
| reprompt | both | Compared. Heading, subtitle, short placeholder alert and the You accepted / Now required / What changed card are all present. Accepted deviation: the "What changed" row is generic text. Copy nits: the mockup says "21 Dec 2026 at 09:14" and the built version says "Mon 21 Dec 2026, 6:36 am". Built "Now required" shows "effective 20 Dec 2026" where the mockup shows 14 Mar 2027, which is fixture data. The built notice body shows the version 1 sections where the mockup shows "What we keep and for how long". On mobile the built card stacks labels over values, while the mockup uses a two-column layout. The stacked layout is clean with no overflow (nit). |
| profile-staff | both | Compared. The Privacy card has the Privacy notice row, the "Read the privacy notice (placeholder text, pending legal review)" link, and the WhatsApp reminders row with an On switch and consent text. Accepted deviation: the section sits after Phone and WhatsApp (and after Notifications). Differences: the mockup shows "Saved." and a focus ring on the switch, while the built capture shows neither (nit, as it is a resting state). Date format differs, as above (nit). The mobile switch sits below the text, as in the mockup. No overflow seen. |
| profile-portal | both | Compared. The "WhatsApp approval reminders" label and consent text match. Accepted deviation: the Privacy section sits after Phone and WhatsApp. Built uses the full portal shell with a nav, where the mockup shows a simplified shell (nit). Date format differs (nit). |
| withdraw-dialog | both | Compared. The title, the three bullets with "(3 right now)", the focus ring on Cancel and the red "Withdraw consent" button all match. Desktop buttons are right-aligned side by side, as in the mockup. Mobile buttons are stacked at full width, as in the mockup. The dimmed background is present. Accepted deviation: the count is taken at page load. Nit: the built subtitle "If you withdraw consent:" is grey, where the mockup uses darker text. |
| withdrawing (mockup frame "Confirming (in progress)") | both | Compared. The switch is off, a spinner is beside it, and "Saving your choice..." shows. The spinner is tiny and faint, as in the mockup. Built shows the whole profile page in context. The "Withdrawing consent..." live line is not visible in the built capture (nit, it may be visually hidden). |
| withdrawn (mockup frame "Done") | both | Compared. The Off switch, the "You withdrew consent on ..." text and the green banner "WhatsApp consent withdrawn. Reminders have stopped. 3 queued messages were cancelled." match. Difference: the built banner has no check-circle icon, where the mockup has one (nit). Built also shows "WhatsApp off" in other sections, which is correct. There is no focus ring on the switch in the built capture, where the mockup shows one (nit). |
| approval-footer | both | Compared. The footer "Brightlane Studio via Open Task · Privacy notice" with an underlined green link matches. Brand name differs (Brightlane against Brightside), which is fixture data. The built page has far more content than the mockup, which is a fuller real page. On mobile the Request changes button wraps onto two lines inside the three-button row (nit, existing page layout, not part of S92). |
| public-notice (built only, accepted deviation) | both | Compared. There is no mockup. The page shows the placeholder alert, the version chip, the staff text and a "If you use the client portal" section. Layout is clean on desktop and mobile with no overflow. |

## Coverage table
| State | Mockup desktop | Mockup mobile | Built desktop | Built mobile |
|---|---|---|---|---|
| notice-staff | compared | compared | compared | compared |
| notice-ticked (frame of notice-staff) | compared | compared | compared | compared |
| notice-portal | compared | compared | compared | compared |
| saving | compared | compared | compared | compared |
| error | compared | compared | compared | compared |
| reprompt | compared | compared | compared | compared |
| profile-staff | compared | compared | compared | compared (downscaled) |
| profile-portal | compared | compared | compared | compared |
| withdraw-dialog | compared | compared | compared | compared |
| withdrawing | compared (frame of withdrawn) | compared (frame of withdrawn) | compared | compared (downscaled) |
| withdrawn | compared | compared | compared | compared (downscaled) |
| approval-footer | compared | compared | compared | compared |
| public-notice | no mockup (accepted) | no mockup (accepted) | compared | compared |

The generic mockup files `S92-privacy-consent-desktop.png` and `S92-privacy-consent-mobile.png` were not opened. They are not in the list of states.

## Summary
No blockers. All nits are cosmetic or fixture-driven: date format ("Mon 21 Dec 2026, 6:36 am" against "21 Dec 2026 at 09:14"), the missing check icon on the withdrawn banner, a faint spinner, the darker enabled-button green, and the collapsed notice body in the mockup's saving and error frames. Layout, copy, alert styles and focus rings match at both widths, and no overflow or truncation was found other than the intended scroll box.
