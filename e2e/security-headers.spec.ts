// E01 S101: the security headers of real answers, and the limit on sign-in emails.
import { expect, test } from "@playwright/test";
import { createUser, emailCount } from "./auth-db";

test("every kind of answer carries the security headers", async ({ request }) => {
  for (const path of ["/", "/sign-in", "/privacy", "/approve/unknown", "/api/export", "/no-such-page"]) {
    const headers = (await request.get(path, { maxRedirects: 0 })).headers();
    expect(headers["content-security-policy"], path).toContain("frame-ancestors 'self'");
    expect(headers["content-security-policy"], path).not.toContain("unsafe-eval");
    expect(headers["x-frame-options"], path).toBe("SAMEORIGIN");
    expect(headers["x-content-type-options"], path).toContain("nosniff");
    expect(headers["strict-transport-security"], path).toBe("max-age=31536000");
    expect(headers["permissions-policy"], path).toContain("camera=()");
    // The approval page keeps its stricter rule.
    expect(headers["referrer-policy"], path).toBe(
      path.startsWith("/approve") ? "no-referrer" : "strict-origin-when-cross-origin",
    );
  }
});

test("the addresses of stored files keep their own, stricter policy", async ({ request }) => {
  for (const path of ["/api/tasks/T-1/files/x", "/portal/tasks/T-1/files/x", "/approve/unknown/file"]) {
    const headers = (await request.get(path, { maxRedirects: 0 })).headers();
    expect(headers["content-security-policy"], path).toBe("default-src 'none'; sandbox");
    expect(headers["x-frame-options"], path).toBe("SAMEORIGIN");
  }
});

test("a page breaks none of the rules, and another site's script is blocked", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.goto("/sign-up");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
  const blocked = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener("securitypolicyviolation", (event) => resolve(event.effectiveDirective));
        const script = document.createElement("script");
        script.src = "https://evil.example/x.js";
        document.head.append(script);
      }),
  );
  expect(blocked).toBe("script-src-elem");
});

test("a sixth request in a row answers as usual and sends no more email", async ({ page }) => {
  const user = await createUser();
  for (let i = 1; i <= 6; i += 1) {
    await page.goto("/sign-in");
    await page.getByLabel("Email address").fill(user.email);
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Check your email" })).toBeVisible();
    await expect.poll(() => emailCount(user.email)).toBe(Math.min(i, 5));
  }
  // Sending happens after the answer: give a wrong sixth email time to appear.
  await page.waitForTimeout(1_000);
  expect(await emailCount(user.email)).toBe(5);
});
