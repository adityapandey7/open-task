// S142: correcting a name or an email address, in My profile (staff and portal),
// behind the link sent to a new address, and by an Admin on the People page. The
// mockup states are named in the comments; every check runs at both viewports.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { emailCount, query, readLink, sessionCount, type TestUser } from "./auth-db";
import {
  addClientUser,
  addMember,
  alert,
  dialog,
  openAs,
  shot,
  signIn,
  status,
  studio,
  viewShot,
} from "./client-work-db";
import {
  breakServerCalls,
  button,
  captureCall,
  expectNoSidewaysScroll,
  hasSessionCookie,
  heading,
  holdServerCalls,
  openAccount,
} from "./helpers";

const fresh = (name = "neha.iyer") => `${name}-${randomUUID().slice(0, 8)}@brightlane.in`;

/** Priya (Admin), Neha (Member) and Anita, a client user of Acme Retail. */
async function world() {
  const all = await studio();
  return {
    ...all,
    neha: await addMember(all.admin, "Neha Iyer", "MEMBER"),
    anita: await addClientUser(all.admin, "Anita Rao", all.acme),
  };
}
type World = Awaited<ReturnType<typeof world>>;

const SURFACES = [
  { name: "staff", path: "/profile", person: (w: World) => w.neha },
  { name: "portal", path: "/portal/profile", person: (w: World) => w.anita },
] as const;

const account = (page: Page) => page.locator("main section[aria-labelledby='pf-account']");
const waiting = (page: Page) => page.locator(".pfwait");
const person = (page: Page, text: string) => page.locator("main li.person").filter({ hasText: text });

async function stored(user: TestUser) {
  const [row] = await query<{ name: string; email: string }>(
    "SELECT name, email FROM users WHERE id = $1",
    [user.userId],
  );
  return row;
}

/** Asks for a new address in My profile, and returns the link that was sent there. */
async function ask(page: Page, email: string) {
  await button(page, "Change email address").click();
  await dialog(page).getByLabel("New email address").fill(email);
  await dialog(page).getByRole("button", { name: "Send the link" }).click();
  await expect(dialog(page)).toHaveCount(0);
  return readLink(email);
}

/** Emails to `address` cannot be stored, so cannot be sent, while `run` runs. */
async function unsendable(address: string, run: () => Promise<void>) {
  const name = `refuse_${randomUUID().replaceAll("-", "")}`;
  await query(
    `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql
     AS $$ BEGIN RAISE EXCEPTION 'refused for a test'; END $$`,
  );
  await query(
    `CREATE TRIGGER ${name} BEFORE INSERT ON outbound_emails
     FOR EACH ROW WHEN (NEW."to" = '${address}') EXECUTE FUNCTION ${name}()`,
  );
  try {
    await run();
  } finally {
    await query(`DROP FUNCTION ${name}() CASCADE`);
  }
}

for (const surface of SURFACES) {
  test.describe(`${surface.name} My profile`, () => {
    // States 1 to 3.
    test("a name is saved at once and shown", async ({ page }) => {
      const w = await world();
      const me = surface.person(w);
      await openAs(page, me, surface.path);
      await expect(account(page)).toContainText(me.email);
      await shot(page, "S142", `${surface.name}-profile`);

      await button(page, "Change name").click();
      const box = dialog(page).getByLabel("Your name");
      await expect(box).toBeFocused();
      await expect(box).toHaveValue(me.name);
      await box.fill("  ");
      await dialog(page).getByRole("button", { name: "Save name" }).click();
      await expect(dialog(page).getByRole("alert")).toHaveText("Enter your name.");
      await expect(box).toBeFocused();
      await box.fill("Neha Iyer-Rao");
      await viewShot(page, "S142", `${surface.name}-name`);

      const release = await holdServerCalls(page);
      await dialog(page).getByRole("button", { name: "Save name" }).click();
      await expect(dialog(page).getByRole("button", { name: "Saving..." })).toBeDisabled();
      await viewShot(page, "S142", `${surface.name}-name-saving`);
      release();
      await expect(dialog(page)).toHaveCount(0);
      await expect(account(page).getByRole("status")).toHaveText("Your name is saved.");
      await expect(account(page).locator("dd").first()).toHaveText("Neha Iyer-Rao");
      expect((await stored(me)).name).toBe("Neha Iyer-Rao");
      if (surface.name === "staff") {
        await expect(await openAccount(page)).toContainText("Neha Iyer-Rao");
      }
    });

    // States 4, 5, 7, 8 and 9: from the form to signing in with the new address.
    test("a new address counts once its link is used, in any browser", async ({ page, browser }) => {
      const w = await world();
      const me = surface.person(w);
      const email = fresh();
      await openAs(page, me, surface.path);
      await button(page, "Change email address").click();
      const box = dialog(page).getByLabel("New email address");
      await expect(box).toBeFocused();
      for (const [typed, error] of [
        ["", "Enter your email address."],
        ["neha", "Enter a full email address, like you@company.com."],
        [me.email.toUpperCase(), "This is already your email address."],
      ]) {
        await box.fill(typed);
        await dialog(page).getByRole("button", { name: "Send the link" }).click();
        await expect(dialog(page).getByRole("alert")).toHaveText(error);
        await expect(box).toBeFocused();
      }
      await box.fill(email);
      await viewShot(page, "S142", `${surface.name}-email`);
      await dialog(page).getByRole("button", { name: "Send the link" }).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(waiting(page)).toContainText(`Open the link we sent to ${email}.`);
      await expect(waiting(page)).toContainText("Until you open it, you sign in with your old address.");
      await expect(account(page)).toContainText(me.email);
      await shot(page, "S142", `${surface.name}-waiting`);
      expect((await stored(me)).email).toBe(me.email);
      expect(await emailCount(me.email)).toBe(1);

      // On another device, where nobody is signed in.
      const link = await readLink(email);
      const other = await browser.newContext({ viewport: page.viewportSize() });
      const phone = await other.newPage();
      await phone.goto(link);
      await expect(heading(phone, "Confirm your new address")).toBeVisible();
      await expect(phone.locator("main")).toContainText(`sign in to Brightlane Studio with ${email}`);
      await expectNoSidewaysScroll(phone);
      await shot(phone, "S142", `${surface.name}-confirm`);
      // Opening is not using it.
      expect((await stored(me)).email).toBe(me.email);
      await button(phone, "Use this address").click();
      await expect(heading(phone, "Your address is changed")).toBeVisible();
      await shot(phone, "S142", `${surface.name}-changed`);
      expect(await stored(me)).toEqual({ name: me.name, email });
      expect(await sessionCount(me.userId)).toBe(0);
      expect(await hasSessionCookie(phone)).toBe(false);

      // Signed out where it was asked for, too.
      await page.reload();
      await expect(page).toHaveURL(/\/sign-in/);

      // The old address gets no sign-in link; the new one signs in.
      await phone.getByRole("link", { name: "Sign in" }).click();
      const old = await emailCount(me.email);
      await phone.getByLabel(/email/i).fill(me.email);
      await phone.locator("main form button[type=submit]").click();
      await expect(heading(phone, "Check your email")).toBeVisible();
      await phone.goto("/sign-in");
      await phone.getByLabel(/email/i).fill(email);
      await phone.locator("main form button[type=submit]").click();
      await phone.goto(await readLink(email, 2));
      await phone.locator("main form button[type=submit]").click();
      await expect(phone).toHaveURL(surface.name === "staff" ? /\/home/ : /\/portal/);
      expect(await emailCount(me.email)).toBe(old);

      // The used link says so.
      await phone.goto(link);
      await expect(heading(phone, "This link was already used")).toBeVisible();
      await shot(phone, "S142", `${surface.name}-used`);
      await other.close();
    });

    // States 5 and 6: Send again, Keep, and an email that did not go.
    test("a waiting address can be sent again or dropped", async ({ page }) => {
      const w = await world();
      const me = surface.person(w);
      const email = fresh();
      await openAs(page, me, surface.path);
      await unsendable(email, async () => {
        await button(page, "Change email address").click();
        await dialog(page).getByLabel("New email address").fill(email);
        await dialog(page).getByRole("button", { name: "Send the link" }).click();
        await expect(account(page).getByRole("alert")).toHaveText(
          `The email to ${email} was not sent. Use Send again to try once more.`,
        );
      });
      await expect(waiting(page)).toContainText("The email with the link was not sent.");
      await shot(page, "S142", `${surface.name}-not-sent`);

      await button(page, "Send again").click();
      await expect(account(page).locator(".pfnote")).toHaveText(
        `A new link is on its way to ${email}. Earlier links no longer work.`,
      );
      const first = await readLink(email);
      await button(page, "Send again").click();
      await expect.poll(() => emailCount(email)).toBe(2);
      await expect(button(page, "Keep my old address")).toBeEnabled();
      const second = await readLink(email, 2);

      await button(page, "Keep my old address").click();
      await expect(account(page).locator(".pfnote")).toHaveText(
        `Your email address stays ${me.email}. The link no longer works.`,
      );
      await expect(waiting(page)).toHaveCount(0);
      await expect(button(page, "Change email address")).toBeFocused();
      for (const link of [first, second]) {
        await page.goto(link);
        await expect(heading(page, "This link no longer works")).toBeVisible();
      }
      expect((await stored(me)).email).toBe(me.email);
    });

    test("a broken connection changes nothing, and what was typed stays", async ({ page }) => {
      const w = await world();
      const me = surface.person(w);
      await openAs(page, me, surface.path);
      const mend = await breakServerCalls(page);
      await button(page, "Change name").click();
      await dialog(page).getByLabel("Your name").fill("Neha Rao");
      await dialog(page).getByRole("button", { name: "Save name" }).click();
      await expect(dialog(page).getByRole("alert")).toHaveText(
        "We could not save your name. Nothing changed. Please try again.",
      );
      await expect(dialog(page).getByLabel("Your name")).toHaveValue("Neha Rao");
      await dialog(page).getByRole("button", { name: "Cancel" }).click();
      await button(page, "Change email address").click();
      await dialog(page).getByLabel("New email address").fill(fresh());
      await dialog(page).getByRole("button", { name: "Send the link" }).click();
      await expect(dialog(page).getByRole("alert")).toHaveText(
        "We could not change your address. Nothing changed. Please try again.",
      );
      await mend();
      expect(await stored(me)).toEqual({ name: me.name, email: me.email });
    });
  });
}

test.describe("the link", () => {
  // State 10.
  test("says why it does nothing: too old, unknown, or the address taken", async ({ page }) => {
    const w = await world();
    const email = fresh();
    await openAs(page, w.neha, "/profile");
    const link = await ask(page, email);
    await addMember(w.admin, "Other Person", "MEMBER").then((other) =>
      query("UPDATE users SET email = $2 WHERE id = $1", [other.userId, email]),
    );
    await page.goto(link);
    await expect(heading(page, "This address cannot be used")).toBeVisible();
    await shot(page, "S142", "in-use");
    await query("UPDATE users SET email = $2 WHERE email = $1", [email, fresh("moved")]);

    await query(
      "UPDATE email_changes SET expires = now() - interval '1 minute' WHERE user_id = $1",
      [w.neha.userId],
    );
    await page.goto(link);
    await expect(heading(page, "This link has expired")).toBeVisible();
    await shot(page, "S142", "expired");
    for (const path of ["/confirm-email", "/confirm-email?token=nonsense", "/confirm-email?token=a&token=b"]) {
      await page.goto(path);
      await expect(heading(page, "This link has expired")).toBeVisible();
    }
    expect((await stored(w.neha)).email).toBe(w.neha.email);
  });

  test("can be tried again when the connection breaks, and tells a page that is late", async ({ page }) => {
    const w = await world();
    const email = fresh();
    await openAs(page, w.neha, "/profile");
    await page.goto(await ask(page, email));
    const mend = await breakServerCalls(page);
    await button(page, "Use this address").click();
    await expect(page.locator("main").getByRole("alert")).toHaveText(
      "We could not change the address. Nothing changed. Please try again.",
    );
    await shot(page, "S142", "confirm-failed");
    await mend();
    expect((await stored(w.neha)).email).toBe(w.neha.email);
    await query("UPDATE email_changes SET cancelled_at = now() WHERE user_id = $1", [w.neha.userId]);
    await button(page, "Try again").click();
    await expect(heading(page, "This link no longer works")).toBeVisible();
    expect((await stored(w.neha)).email).toBe(w.neha.email);
  });
});

test.describe("the People page", () => {
  // States 11 and 12.
  test("an Admin corrects a name at once, and an address once it is confirmed", async ({ page }) => {
    const w = await world();
    const email = fresh();
    await openAs(page, w.admin, "/people");
    await shot(page, "S142", "people");
    await button(page, "Edit details: Neha Iyer").click();
    const name = dialog(page).getByLabel("Name", { exact: true });
    const box = dialog(page).getByLabel("Email address");
    const save = dialog(page).getByRole("button", { name: "Save", exact: true });
    await expect(name).toHaveValue("Neha Iyer");
    await expect(box).toHaveValue(w.neha.email);
    await viewShot(page, "S142", "people-dialog");
    await box.fill(w.arjun.email);
    await save.click();
    await expect(dialog(page).getByRole("alert")).toHaveText("Arjun Mehta already uses this address.");
    await expect(box).toBeFocused();
    await name.fill("");
    await save.click();
    await expect(dialog(page).getByRole("alert")).toHaveText("Enter a name.");
    await expect(name).toBeFocused();
    expect(await stored(w.neha)).toEqual({ name: "Neha Iyer", email: w.neha.email });

    await name.fill("Neha Rao");
    await box.fill(w.neha.email);
    await save.click();
    await expect(status(page)).toHaveText("The details of Neha Rao are saved.");
    await expect(person(page, w.neha.email)).toContainText("Neha Rao");

    await button(page, "Edit details: Neha Rao").click();
    await box.fill(email);
    await save.click();
    await expect(status(page)).toHaveText(
      `We sent a link to ${email}. Neha Rao signs in with the old address until they open it.`,
    );
    await expect(person(page, "Neha Rao")).toContainText(`Waiting for ${email} to be confirmed`);
    await expect(person(page, "Neha Rao")).toContainText(w.neha.email);
    await shot(page, "S142", "people-waiting");

    await button(page, "Edit details: Neha Rao").click();
    await expect(waiting(page)).toContainText(`${email} is waiting to be confirmed.`);
    await viewShot(page, "S142", "people-dialog-waiting");
    await waiting(page).getByRole("button", { name: "Send again" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(status(page)).toContainText(`We sent a link to ${email}.`);
    const link = await readLink(email, 2);

    await page.goto(link);
    await button(page, "Use this address").click();
    await expect(heading(page, "Your address is changed")).toBeVisible();
    // Only Neha is signed out: this browser is still the Admin's.
    await page.goto("/people");
    await expect(person(page, "Neha Rao")).toContainText(email);
    await expect(person(page, "Neha Rao")).not.toContainText("Waiting for");
  });

  test("an Admin can drop a waiting address, and nobody else can do any of it", async ({ page }) => {
    const w = await world();
    const email = fresh();
    await openAs(page, w.admin, "/people");
    await button(page, "Edit details: Neha Iyer").click();
    await dialog(page).getByLabel("Email address").fill(email);
    const call = await captureCall(page, dialog(page).getByRole("button", { name: "Save", exact: true }), w.neha.membershipId);
    for (const user of [w.arjun, w.neha, w.anita]) {
      await signIn(page, user);
      const reply = await call(page.request, [
        user.membershipId,
        w.neha.membershipId,
        "Hostile",
        email,
        w.neha.email,
      ]);
      expect(await reply.text()).toContain('"status":"forbidden"');
    }
    expect(await stored(w.neha)).toEqual({ name: "Neha Iyer", email: w.neha.email });
    expect(await emailCount(email)).toBe(0);

    await openAs(page, w.admin, "/people");
    await button(page, "Edit details: Neha Iyer").click();
    await dialog(page).getByLabel("Email address").fill(email);
    await dialog(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(person(page, "Neha Iyer")).toContainText("Waiting for");
    await button(page, "Edit details: Neha Iyer").click();
    await waiting(page).getByRole("button", { name: "Keep the old address" }).click();
    await expect(status(page)).toHaveText(`The address stays ${w.neha.email}. The link no longer works.`);
    await expect(person(page, "Neha Iyer")).not.toContainText("Waiting for");
    await expect(alert(page)).toHaveCount(0);
    await page.goto(await readLink(email));
    await expect(heading(page, "This link no longer works")).toBeVisible();
  });

  test("says when the person was deactivated while the dialog was open", async ({ page }) => {
    const w = await world();
    await openAs(page, w.admin, "/people");
    await button(page, "Edit details: Neha Iyer").click();
    await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [w.neha.membershipId]);
    await dialog(page).getByLabel("Name", { exact: true }).fill("Neha Rao");
    await dialog(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("Neha Iyer was deactivated while this was open.");
    expect((await stored(w.neha)).name).toBe("Neha Iyer");
  });
});
