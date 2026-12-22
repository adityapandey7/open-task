// S40: My profile, a person's own phone number and WhatsApp opt-in, on the staff
// app (/profile) and in the client portal (/portal/profile). Mockup states are
// named in the comments; every check runs at both viewports.
import { expect, test, type Page } from "@playwright/test";
import { query, type TestUser } from "./auth-db";
import {
  addClientUser,
  addMember,
  openAs,
  shot,
  studio,
} from "./client-work-db";
import { breakServerCalls, button, heading, holdServerCalls, isNarrow } from "./helpers";
import { mayWhatsApp } from "../src/lib/whatsapp-consent";

const NUMBER = "98765 43210";
const SHOWN = "+91 98765 43210";
const SINCE = /WhatsApp is on since \w{3} \d{1,2} \w{3} 20\d\d, \d{1,2}:\d{2} [ap]m\./;

interface Surface {
  name: "staff" | "portal";
  path: string;
  menu: string;
  person: (w: World) => TestUser;
}
type World = Awaited<ReturnType<typeof world>>;

/** Priya (Admin), a Member, and two client users of Acme Retail. */
async function world() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const anita = await addClientUser(all.admin, "Anita Rao", all.acme);
  const karan = await addClientUser(all.admin, "Karan Malhotra", all.acme);
  return { ...all, neha, anita, karan };
}

const SURFACES: Surface[] = [
  { name: "staff", path: "/profile", menu: "Menu", person: (w) => w.admin },
  { name: "portal", path: "/portal/profile", menu: "Portal menu", person: (w) => w.anita },
];

const page$ = (page: Page) => page.locator("main .pf");
// The phone form only: the staff page also has the notification choices (S59).
const form = (page: Page) => page$(page).locator("form#phone-whatsapp");
const phoneBox = (page: Page) => form(page).getByLabel("Mobile phone number");
const whatsappBox = (page: Page) =>
  form(page).getByLabel("Send me WhatsApp messages on this number");
const save = (page: Page) => form(page).getByRole("button", { name: /^Sav/ });
const notice = (page: Page) => form(page).getByRole("status");
const problem = (page: Page) => form(page).getByRole("alert");
const pill = (page: Page) => form(page).locator(".pill");

interface Row {
  phone: string | null;
  whatsapp_opt_in_at: Date | null;
  whatsapp_opt_out_at: Date | null;
}
async function stored(user: TestUser): Promise<Row> {
  const [row] = await query<Row>(
    "SELECT phone, whatsapp_opt_in_at, whatsapp_opt_out_at FROM users WHERE id = $1",
    [user.userId],
  );
  return row;
}

async function setStored(user: TestUser, sql: string) {
  await query(`UPDATE users SET ${sql} WHERE id = $1`, [user.userId]);
}

/** Opens My profile from the header link, or the menu on a narrow screen. */
async function goToProfile(page: Page, surface: Surface) {
  if (isNarrow(page)) {
    const menu = page.getByRole("dialog", { name: surface.menu });
    if (!(await menu.isVisible())) await button(page, "Open menu").click();
    await menu.getByRole("link", { name: "My profile" }).click();
  } else {
    await page.getByRole("banner").getByRole("link", { name: "My profile" }).click();
  }
  await expect(heading(page, "My profile")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${surface.path}$`));
}

for (const surface of SURFACES) {
  test.describe(`${surface.name} My profile`, () => {
    // States A1 to A4: where the page lives, reached from another page.
    test("is reached from the header link, or the menu on a phone", async ({ page }) => {
      const w = await world();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await openAs(page, surface.person(w), surface.name === "staff" ? "/home" : "/portal");
      if (isNarrow(page)) {
        await button(page, "Open menu").click();
        const menu = page.getByRole("dialog", { name: surface.menu });
        const link = menu.getByRole("link", { name: "My profile" });
        await expect(link).toHaveAttribute("href", surface.path);
        await expect(link).not.toHaveAttribute("aria-current", "page");
        await shot(page, "S40", `${surface.name}-menu`);
      } else {
        const link = page.getByRole("banner").getByRole("link", { name: "My profile" });
        await expect(link).toHaveAttribute("href", surface.path);
      }
      await goToProfile(page, surface);
      await expect(page).toHaveTitle("My profile - Open Task");
      // The page is the current one, in whichever place the link is.
      if (isNarrow(page)) {
        await button(page, "Open menu").click();
        await expect(
          page
            .getByRole("dialog", { name: surface.menu })
            .getByRole("link", { name: "My profile" }),
        ).toHaveAttribute("aria-current", "page");
        await page.keyboard.press("Escape");
      } else {
        await expect(
          page.getByRole("banner").getByRole("link", { name: "My profile" }),
        ).toHaveAttribute("aria-current", "page");
      }
      expect(errors).toEqual([]);
    });

    // States C1/D1 (nothing set yet): the consent wording is there before anyone ticks.
    test("starts empty with the consent wording already visible", async ({ page }) => {
      const w = await world();
      const person = surface.person(w);
      await openAs(page, person, surface.path);
      await expect(page$(page).getByRole("heading", { level: 2 })).toHaveText([
        "Your account",
        "Phone and WhatsApp",
        // The team also chooses its notifications here (S59).
        ...(surface.name === "staff" ? ["Notifications"] : []),
        // The notice accepted and the WhatsApp consent switch (E11 S92).
        "Privacy",
      ]);
      // "Your account" is the first definition list; the Privacy section has one too.
      const account = page$(page).locator("section dl").first();
      await expect(account).toContainText(person.name);
      await expect(account).toContainText(person.email);
      await expect(phoneBox(page)).toHaveValue("");
      await expect(whatsappBox(page)).not.toBeChecked();
      await expect(pill(page)).toHaveText("WhatsApp off");
      await expect(form(page).getByRole("heading", { name: "What you agree to" })).toBeVisible();
      await expect(form(page)).toContainText("turn this off and select Save");
      if (surface.name === "portal") {
        await expect(form(page)).toContainText("Acme Retail");
        await expect(account).toContainText("Acme Retail");
      } else {
        // S60: the staff text lists exactly what WhatsApp carries.
        await expect(form(page)).toContainText(
          "If you turn this on, Brightlane Studio will send WhatsApp messages to this number, and only these:",
        );
        await expect(form(page)).not.toContainText("Nothing is sent to staff on WhatsApp yet");
      }
      await shot(page, "S40", `${surface.name}-default`);
    });

    // Acceptance 1: a valid number and opt-in records the consent time.
    test("saving a valid number and opting in records the consent time", async ({ page }) => {
      const w = await world();
      const person = surface.person(w);
      await openAs(page, person, surface.path);
      const before = Date.now();
      await phoneBox(page).fill(NUMBER);
      await whatsappBox(page).check();
      await save(page).click();

      await expect(notice(page)).toContainText(`WhatsApp messages are on for ${SHOWN}`);
      await expect(phoneBox(page)).toHaveValue(SHOWN);
      await expect(pill(page)).toHaveText("WhatsApp on");
      await expect(form(page)).toContainText(SINCE);
      const row = await stored(person);
      expect(row.phone).toBe("+919876543210");
      // Set by the server, now.
      expect(row.whatsapp_opt_in_at).not.toBeNull();
      expect(row.whatsapp_opt_in_at!.getTime()).toBeGreaterThanOrEqual(before - 2_000);
      expect(row.whatsapp_opt_in_at!.getTime()).toBeLessThanOrEqual(Date.now() + 2_000);
      expect(row.whatsapp_opt_out_at).toBeNull();
      await shot(page, "S40", `${surface.name}-saved-on`);

      // It is still there on a fresh load, formatted.
      await page.reload();
      await expect(phoneBox(page)).toHaveValue(SHOWN);
      await expect(whatsappBox(page)).toBeChecked();
      await expect(form(page)).toContainText(SINCE);
    });

    // Acceptance 2: no opt-in, or an opt-out, means nothing may be sent.
    test("a number without an opt-in, and an opt-out, do not allow WhatsApp", async ({ page }) => {
      const w = await world();
      const person = surface.person(w);
      await openAs(page, person, surface.path);
      await phoneBox(page).fill(NUMBER);
      await save(page).click();
      await expect(notice(page)).toContainText(
        `We will not send WhatsApp messages to ${SHOWN}`,
      );
      await expect(form(page)).toContainText("We have your number but will not send WhatsApp");
      expect(mayWhatsApp(toConsent(await stored(person)))).toBe(false);

      await whatsappBox(page).check();
      await save(page).click();
      await expect(pill(page)).toHaveText("WhatsApp on");
      expect(mayWhatsApp(toConsent(await stored(person)))).toBe(true);

      await whatsappBox(page).uncheck();
      await save(page).click();
      await expect(notice(page)).toContainText(
        `We will not send WhatsApp messages to ${SHOWN}`,
      );
      await expect(pill(page)).toHaveText("WhatsApp off");
      await expect(form(page)).toContainText(
        /You turned it off on \w{3} \d{1,2} \w{3} 20\d\d, \d{1,2}:\d{2} [ap]m\. No WhatsApp messages are sent to you\./,
      );
      const row = await stored(person);
      expect(row.phone).toBe("+919876543210");
      expect(row.whatsapp_opt_in_at).not.toBeNull();
      expect(row.whatsapp_opt_out_at).not.toBeNull();
      expect(mayWhatsApp(toConsent(row))).toBe(false);
      await shot(page, "S40", `${surface.name}-opted-out`);

      // Turning it on again records a new opt-in time.
      await whatsappBox(page).check();
      await save(page).click();
      await expect(pill(page)).toHaveText("WhatsApp on");
      const again = await stored(person);
      expect(again.whatsapp_opt_in_at!.getTime()).toBeGreaterThan(
        row.whatsapp_opt_in_at!.getTime(),
      );
      expect(mayWhatsApp(toConsent(again))).toBe(true);
    });

    // State: invalid number. Nothing is saved, including the checkbox.
    test("refuses a number it cannot use and saves nothing", async ({ page }) => {
      const w = await world();
      const person = surface.person(w);
      await openAs(page, person, surface.path);
      await phoneBox(page).fill("98765 4321");
      await whatsappBox(page).check();
      await save(page).click();
      await expect(problem(page)).toContainText("Enter a valid phone number.");
      await expect(phoneBox(page)).toHaveAttribute("aria-invalid", "true");
      await expect(phoneBox(page)).toBeFocused();
      await expect(phoneBox(page)).toHaveValue("98765 4321");
      await expect(whatsappBox(page)).toBeChecked();
      await expect(phoneBox(page)).toHaveAccessibleDescription(/Enter a valid phone number\./);
      expect(await stored(person)).toEqual({
        phone: null,
        whatsapp_opt_in_at: null,
        whatsapp_opt_out_at: null,
      });
      await shot(page, "S40", `${surface.name}-invalid`);
      // Typing again takes the message away.
      await phoneBox(page).fill("98765 43210");
      await expect(problem(page)).toHaveCount(0);
    });

    // State: opt-in without a number is refused.
    test("refuses opting in without a number, keeping the box ticked", async ({ page }) => {
      const w = await world();
      const person = surface.person(w);
      await openAs(page, person, surface.path);
      await whatsappBox(page).check();
      await save(page).click();
      await expect(problem(page)).toHaveText(
        "Add your phone number to turn on WhatsApp. Nothing was saved.",
      );
      await expect(phoneBox(page)).toBeFocused();
      await expect(whatsappBox(page)).toBeChecked();
      expect(await stored(person)).toEqual({
        phone: null,
        whatsapp_opt_in_at: null,
        whatsapp_opt_out_at: null,
      });
      await shot(page, "S40", `${surface.name}-needphone`);
    });

    test("removing the number turns WhatsApp off", async ({ page }) => {
      const w = await world();
      const person = surface.person(w);
      await openAs(page, person, surface.path);
      await phoneBox(page).fill(NUMBER);
      await whatsappBox(page).check();
      await save(page).click();
      await expect(pill(page)).toHaveText("WhatsApp on");
      await phoneBox(page).fill("");
      await save(page).click();
      await expect(notice(page)).toContainText("No phone number is stored");
      await expect(pill(page)).toHaveText("WhatsApp off");
      await expect(whatsappBox(page)).not.toBeChecked();
      const row = await stored(person);
      expect(row.phone).toBeNull();
      expect(row.whatsapp_opt_out_at).not.toBeNull();
    });

    // State: saving. The form cannot change mid-save.
    test("shows Saving... and cannot be changed while it is held", async ({ page }) => {
      const w = await world();
      await openAs(page, surface.person(w), surface.path);
      await phoneBox(page).fill(NUMBER);
      await whatsappBox(page).check();
      const release = await holdServerCalls(page);
      await save(page).click();
      await expect(save(page)).toHaveText("Saving...");
      await expect(save(page)).toBeDisabled();
      await expect(phoneBox(page)).toHaveAttribute("readonly", "");
      await expect(whatsappBox(page)).toBeDisabled();
      await expect(form(page)).toHaveAttribute("aria-busy", "true");
      await shot(page, "S40", `${surface.name}-saving`);
      release();
      await expect(notice(page)).toContainText("Saved.");
      await expect(save(page)).toHaveText("Save");
    });

    // State: save failed. Nothing changed, values kept, Save retries.
    test("says nothing was changed when saving fails, and Save retries", async ({ page }) => {
      const w = await world();
      const person = surface.person(w);
      await openAs(page, person, surface.path);
      await phoneBox(page).fill(NUMBER);
      await whatsappBox(page).check();
      const restore = await breakServerCalls(page);
      await save(page).click();
      await expect(problem(page)).toContainText("We could not save your changes.");
      await expect(problem(page)).toContainText("Nothing was changed.");
      await expect(phoneBox(page)).toHaveValue(NUMBER);
      await expect(whatsappBox(page)).toBeChecked();
      await expect(pill(page)).toHaveText("WhatsApp off");
      expect((await stored(person)).phone).toBeNull();
      await shot(page, "S40", `${surface.name}-failed`);
      await restore();
      await save(page).click();
      await expect(notice(page)).toContainText("Saved.");
      expect((await stored(person)).phone).toBe("+919876543210");
    });

    // State: load failed. The shell stays usable; there is no form to save over.
    test("says it could not load, with a retry, and no form", async ({ page }) => {
      const w = await world();
      const person = surface.person(w);
      // A time the page cannot word makes loading fail, as a broken read would.
      await setStored(
        person,
        "phone = '+919876543210', whatsapp_opt_in_at = 'infinity'",
      );
      await openAs(page, person, surface.path);
      await expect(page$(page).getByRole("alert")).toContainText(
        "We could not load your profile.",
      );
      await expect(form(page)).toHaveCount(0);
      await expect(heading(page, "My profile")).toBeVisible();
      await expect(page.getByRole("banner").getByRole("link", { name: "My profile" }).or(
        button(page, "Open menu"),
      ).first()).toBeVisible();
      await shot(page, "S40", `${surface.name}-load-failed`);
      await setStored(person, "whatsapp_opt_in_at = now()");
      await page$(page).getByRole("button", { name: "Try again" }).click();
      await expect(phoneBox(page)).toHaveValue(SHOWN);
    });

    // State: long values wrap; an international number is accepted as it is.
    test("wraps long names and accepts an international number", async ({ page }) => {
      const w = await world();
      const person = surface.person(w);
      const long = "Venkataraghavan-Subramaniam ".repeat(4).trim();
      await query("UPDATE users SET name = $2 WHERE id = $1", [person.userId, long]);
      await openAs(page, person, surface.path);
      await phoneBox(page).fill("+971 50 123 4567");
      await whatsappBox(page).check();
      await save(page).click();
      await expect(notice(page)).toContainText("WhatsApp messages are on for +971 501 234 567");
      expect((await stored(person)).phone).toBe("+971501234567");
      await shot(page, "S40", `${surface.name}-long`);
    });

    // State: keyboard focus. Tab order is phone number, checkbox, Save.
    test("can be used from the keyboard", async ({ page }) => {
      const w = await world();
      await openAs(page, surface.person(w), surface.path);
      await phoneBox(page).focus();
      await page.keyboard.type(NUMBER);
      await page.keyboard.press("Tab");
      await expect(whatsappBox(page)).toBeFocused();
      await page.keyboard.press("Space");
      await expect(whatsappBox(page)).toBeChecked();
      await page.keyboard.press("Tab");
      await expect(save(page)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(pill(page)).toHaveText("WhatsApp on");
    });
  });
}

// Section B of the mockup: only you can edit it, and the people lists show nothing.
test.describe("other people's lists", () => {
  test("the staff People page shows no number or WhatsApp status, even to an Admin", async ({ page }) => {
    const w = await world();
    await query(
      "UPDATE users SET phone = '+919876500001', whatsapp_opt_in_at = now() WHERE id = ANY($1)",
      [[w.neha.userId, w.admin.userId, w.anita.userId]],
    );
    await openAs(page, w.admin, "/people");
    const main = page.locator("main");
    await expect(main.getByText(w.neha.name)).toBeVisible();
    await expect(main).not.toContainText("98765");
    await expect(main).not.toContainText(/whatsapp|phone/i);
    // The only controls are the existing ones; nothing edits another person.
    await expect(main.locator('input[type="tel"]')).toHaveCount(0);
    await shot(page, "S40", "staff-people");
  });

  test("the portal People page shows colleagues by name only", async ({ page }) => {
    const w = await world();
    await query(
      "UPDATE users SET phone = '+919876500002', whatsapp_opt_in_at = now() WHERE id = ANY($1)",
      [[w.karan.userId, w.anita.userId]],
    );
    await openAs(page, w.anita, "/portal/people");
    const main = page.locator("main");
    await expect(main.getByText(w.karan.name)).toBeVisible();
    await expect(main).not.toContainText("98765");
    await expect(main).not.toContainText(/whatsapp|phone/i);
    await shot(page, "S40", "portal-people");
  });

  test("My profile shows only the signed-in person's own number", async ({ page }) => {
    const w = await world();
    await query(
      "UPDATE users SET phone = '+919876500003' WHERE id = $1",
      [w.neha.userId],
    );
    await query(
      "UPDATE users SET phone = '+919876500004' WHERE id = $1",
      [w.admin.userId],
    );
    await openAs(page, w.admin, "/profile");
    await expect(phoneBox(page)).toHaveValue("+91 98765 00004");
    await expect(page.locator("main")).not.toContainText("98765 00003");
  });

  test("a client user is sent away from the staff profile, and staff from the portal's", async ({ page }) => {
    const w = await world();
    await openAs(page, w.anita, "/profile");
    await expect(page).toHaveURL(/\/portal$/);
    await openAs(page, w.admin, "/portal/profile");
    await expect(page).toHaveURL(/\/home$/);
  });
});

function toConsent(row: Row) {
  return {
    phone: row.phone,
    whatsappOptInAt: row.whatsapp_opt_in_at,
    whatsappOptOutAt: row.whatsapp_opt_out_at,
  };
}
