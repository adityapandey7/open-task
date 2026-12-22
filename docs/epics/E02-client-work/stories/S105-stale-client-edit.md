---
id: S105
epic: E02
title: Stop a stale client edit overwriting newer Manager assignments
status: done
ui: true
size: S
depends_on: [S12]
mockup: "docs/epics/E02-client-work/mockups/S105-stale-client-edit.html"
---

## User story
As an Admin, I want to be told when a client was changed while I was editing it, so that I do not undo another Admin's choice of Managers without knowing.

## Acceptance criteria
- **Given** the Edit client dialog is open and another Admin changes the client's Managers or name **When** I press Save changes **Then** nothing is stored, the dialog stays open, and it says what changed.
- **Given** that refusal **When** I look at the form **Then** the newer Managers are in the list, marked "Added while you were editing" or "Removed while you were editing", and my own ticks and typed name are kept.
- **Given** that refusal **When** I save again **Then** exactly what is shown is stored, unless the client changed once more, which is refused the same way.
- **Given** I untick a Manager the other Admin added **When** I look at the dialog **Then** it warns that this person will lose access, as it already does for any saved Manager.
- **Given** both of us ended up with the same name and Managers, or nothing changed meanwhile **When** I save **Then** it is saved with no message about a change.
- **Given** two saves at the same moment **When** both are based on the same earlier state **Then** only one is stored and the other is refused.

## Notes
- The dialog sends what it was opened with (name and Manager ids), and `save` in `src/server/work/clients.ts` compares that with what is stored, inside the transaction. No migration. The client row must be locked before it is read (the transaction runs at the default isolation level); today `get` comes before `rename`.
- Compare only people who are active Managers now. Someone deactivated or demoted meanwhile already has their own message ("Someone you chose is no longer an active Manager. Check the list.") and must not cause a second refusal.
- After a refusal, the ticks are the stored Managers, plus those I ticked, minus those I unticked. The name is mine if I changed it, else the stored one. The refusal carries the latest client, which becomes the new starting point.
- **By whom and when:** not shown. Client changes are not written to the activity log (it holds tasks only) and nothing stores who made them. `updated_at` changes on each save of the dialog, but not when a role change takes a Manager off the client.
- **Archived or deleted meanwhile:** cannot happen. No code archives or deletes a client. The existing answer for a client that is not found ("We could not save your changes. Please try again.") stays, and is not drawn.
- Focus goes to the message, as Save is at the foot of the dialog. After an ordinary failure it goes back to Save (S104).
- One new CSS rule, for the lines under a Manager's name.
- Not drawn, unchanged: New client, name errors, no Managers yet, no longer an Admin (S12 mockup, states 9 to 15 and 21).

### Open questions (recommended answer first)
- After a refusal, merge both people's changes, or keep my ticks exactly as they were? Recommended: merge. With my old ticks, pressing Save again would undo the other Admin's choice after all.
- Refuse at all when the changes do not touch each other (they added Rahul, I added Kavita)? Recommended: yes, so that whoever gives access sees the full list first. The other way is to store both without a word.
- Record who changed a client, so the message can name them? Recommended: not in this story; it needs client entries in the activity log.

## Test plan
- Unit: working out the changes and the merged choice.
- Integration: changed Managers, changed name, same result, a Manager demoted meanwhile, two saves at the same moment.
- E2E (Playwright): one test per UI criterion, both widths, with the other Admin's change made through the database.
