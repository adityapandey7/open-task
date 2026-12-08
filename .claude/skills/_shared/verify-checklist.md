# Verify checklist

Run in order; stop at first failure and fix (max 3 loops, then report to user).

1. `npx tsc --noEmit`
2. `npm run lint`
3. `npx vitest run`
4. UI stories only:
   - `npx playwright test` — at least one test per UI-observable acceptance criterion.
   - Screenshots at 1280px and 390px saved to `e2e/__screenshots__/<story-id>-{desktop,mobile}.png`.
   - Compare against approved mockup (`mockup:` in story frontmatter): layout, copy, states, spacing, responsiveness. List every difference; fix or justify.
5. Report: commands run, pass/fail, screenshot paths, deviations. Do not claim success for anything not actually run.
