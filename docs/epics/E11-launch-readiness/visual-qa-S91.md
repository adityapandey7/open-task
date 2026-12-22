# S91 visual QA (read-only comparison)

All 40 images opened (20 built in e2e/__screenshots__, 20 mockups). No blockers.

Global differences, not repeated below:
- The built pages sit inside the real app shell (sidebar, Quick add card, top bar). The mockups use a simplified top bar with a role pill. This is expected.
- Times show UTC (accepted deviation).
- Built data differs (Priya Sharma vs Anita Rao, 17 KB / 29 spreadsheets / 13 records / 1 file vs 48.6 MB / 14 / 6,412 / 384). This is fixture data, not a defect.
- Card width, heading sizes, badge colours, alert colours (green info, amber warn, red error) and button styles are the same in every state.

| State | Width | Result |
|---|---|---|
| idle | desktop | Compared. Same card, bullet list, info alert, button and "No export has been made yet." Copy differs: "custom fields" instead of "templates" (accepted). Nit only. |
| idle | mobile | Compared. Same stacking, and the alert and full-width button wrap the same. Same copy deviation. Nit. |
| requesting | desktop | Compared. Same "Request an export" card, spinner button and "Sending your request...". Nit only. |
| requesting | mobile | Compared. Button is full width with a spinner, same as the mockup. Nit only. |
| preparing | desktop | Compared. Same progress bar (55%), the 3-step list, the disabled button with its helper text and the status line. Only the timestamp differs (UTC). Nit. |
| preparing | mobile | Compared. Same stacking; the disabled button is full width and the helper text is below it. Nit. |
| ready | desktop | Compared. Same success alert, file row with size and Download button, detail rows, "Need a fresh copy?" note and status line. "Request a new export" is a grey button instead of the mockup's outlined white one (accepted). The built "Requested by" values sit in one column aligned a little further right (nit). |
| ready | mobile | Compared. Difference: the built file size (17 KB) sits beside the filename, while the mockup puts it on its own line under the filename (nit). The Download button is full width in both. The new-export button is grey, not outlined (accepted). |
| expired | desktop | Compared. Same amber alert, struck-through filename with "File deleted", rows and green Request export button. Built rows say "You (Priya Sharma)", the mockup says "Anita Rao" (fixture data). Nit. |
| expired | mobile | Compared. The filename wraps and "File deleted" is on its own line in both. Nit. |
| failed | desktop | Compared. Same red alert with Try again button, Failed badge, Started and Stopped rows, status line. The reference code differs (fixture). Nit. |
| failed | mobile | Compared. Same wrapping and stacking. Nit. |
| request-error | desktop | Compared. Same card, red alert, Try again button and "Error: export not requested." Nit only. |
| request-error | mobile | Compared. The built Try again button is a darker green than the mockup's (looks like a focus or hover state). The rest is the same. Nit. |
| already-running | desktop | Compared. Same info alert, in-progress card, 30% bar, disabled button with "Unavailable while Rahul's export is running." and status line. Nit. |
| already-running | mobile | Compared. Same stacking and copy wrapping. Nit. |
| non-admin | desktop | Compared. Same heading, copy and Back to My Work button. The built page has the app shell with the Member sidebar (no Dashboard, Import, People, Settings), which is correct for a Member. It has no role pill in the header, but "Your role: Member" shows in the sidebar. Nit. |
| non-admin | mobile | Compared. Heading wraps to two lines in both. Built page shows the Quick add card above it. Nit. |
| link-denied | desktop | Compared. Same heading, copy and button. No app shell and no header or role pill (accepted). Nit. |
| link-denied | mobile | Compared. Same wrapping and button. No shell (accepted). Nit. |

## Coverage

| State | Desktop | Mobile |
|---|---|---|
| idle | compared | compared |
| requesting | compared | compared |
| preparing | compared | compared |
| ready | compared | compared |
| expired | compared | compared |
| failed | compared | compared |
| request-error | compared | compared |
| already-running | compared | compared |
| non-admin | compared | compared |
| link-denied | compared | compared |

Not compared: none. No screenshot is missing. The mockup folder also has part1-3 stitched images, which I did not open.

Blockers: none. Not checked: console errors and failed requests, because the task said not to run anything.
