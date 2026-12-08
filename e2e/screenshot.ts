import { test, type Page } from "@playwright/test";

/** Saves e2e/__screenshots__/<id>-{desktop,mobile}.png for the current project. */
export async function saveScreenshot(page: Page, id: string): Promise<void> {
  await page.screenshot({
    path: `e2e/__screenshots__/${id}-${test.info().project.name}.png`,
    fullPage: true,
  });
}
