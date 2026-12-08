import { test, type Page } from "@playwright/test";

/**
 * Saves e2e/__screenshots__/<id>-{desktop,mobile}[-<state>].png for the current
 * project.
 */
export async function saveScreenshot(
  page: Page,
  id: string,
  state?: string,
): Promise<void> {
  const suffix = state ? `-${state}` : "";
  await page.screenshot({
    path: `e2e/__screenshots__/${id}-${test.info().project.name}${suffix}.png`,
    fullPage: true,
  });
}
