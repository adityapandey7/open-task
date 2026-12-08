import { expect, test } from "@playwright/test";
import { saveScreenshot } from "./screenshot";

test("home page loads without errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Open Task" })).toBeVisible();
  await saveScreenshot(page, "S02");
  expect(errors).toEqual([]);
});
