---
id: S107
epic: E02
title: Limit tag suggestions by client access and allow removing unused tags
status: done
ui: true
size: S
depends_on: [S18, S23]
mockup: "docs/epics/E02-client-work/mockups/S107-tags.html"
---

## User story
As an Admin, I want tag suggestions to follow who may see what, and to remove tags nobody uses, so that client work is not revealed and the list stays tidy.

## Acceptance criteria
- **Given** a Manager who may edit a task's tags **When** they type in Add a tag **Then** only tags on at least one task they may see are suggested, and the page they receive holds no other tag names.
- **Given** an Admin **When** they type in Add a tag **Then** every tag of the workspace can be suggested, unused ones too.
- **Given** a Manager types the full name of a tag they are not shown **When** they add it **Then** the task gets the existing tag; no second tag is made.
- **Given** an Admin **When** they open Settings, then Tags **Then** unused tags are listed first, each with Remove, and tags in use are listed with the number of tasks and no button.
- **Given** an unused tag **When** the Admin presses Remove and confirms **Then** the tag is gone from the list and from suggestions, and the page says "[Tag] removed."
- **Given** a task started using the tag meanwhile **When** the Admin confirms **Then** nothing is removed, the dialog says how many tasks now use it, and the tag is listed under In use.
- **Given** the removal fails **When** the message appears **Then** the tag is still there and Remove can be pressed again.
- **Given** anyone who is not an Admin **When** they open the Tags page or send a removal directly **Then** it is refused and nothing changes.

## Notes
- Where it lives: one row in Settings and one page, `/settings/tags`, made of the existing list rows, chips and confirm dialog. The tag picker was not chosen: it shows six suggestions for what is typed, only on a task, so an Admin could not find unused tags there. One new CSS rule.
- Suggestions: `getTaskPanels` (`src/server/work/task-panels.ts`) uses `tags.list()`. The filter bar already uses `tags.onTasksOf(listFilter(...))`; use the same for anyone but an Admin.
- Counts are of all tasks, completed ones too. The page is Admin only, so they reveal nothing.
- Removal counts the uses inside its transaction. The database also refuses to delete a tag that a task has. `tags.ensure` followed by `attach` (adding a tag, and the import) can meet a removal of the same tag: `ensure` should lock the row, so that one waits for the other and neither fails.
- A tag another Admin removed first counts as removed: the same success message.
- Task history stores the tag's name, so it is not affected. Saved views that filter by an unused tag already match no task and the filter bar already does not offer it.
- New action and page: add them to `tests/support/access-registry.ts`.
- If the Admin's role changed meanwhile, the dialog says "You cannot remove tags. Only a workspace Admin can. Nothing was changed." and the page loads again on Close.
- Not included: renaming or merging tags, removing a tag that is in use, removing several at once.

### Open questions (recommended answer first)
- A Manager who adds a hidden tag by its full name can tell it existed if the spelling comes back with other capitals. Recommended: accept. Tag names are unique in the workspace ignoring case.
- Should a tag be removed by itself when its last task lets it go? Recommended: no. It would vanish from an Admin's suggestions without anyone asking.
- Should the count link to those tasks? Recommended: not now.

## Test plan
- Unit: none beyond the wording of counts.
- Integration: suggestions for an Admin, a Manager with and without the client, and a Manager whose assignment ended; removal of an unused, a used, an already removed and another workspace's tag; removal and adding at the same moment; refusal for every other role.
- E2E (Playwright): one test per UI criterion, both widths.
