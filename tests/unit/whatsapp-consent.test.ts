import { describe, expect, it } from "vitest";
import { mayWhatsApp } from "../../src/lib/whatsapp-consent";

const PHONE = "+919876543210";
const T1 = new Date("2026-12-08T10:42:00Z");
const T2 = new Date("2026-12-09T11:00:00Z");

describe("mayWhatsApp", () => {
  it("is yes only with a number and an opt-in nobody withdrew", () => {
    expect(
      mayWhatsApp({ phone: PHONE, whatsappOptInAt: T1, whatsappOptOutAt: null }),
    ).toBe(true);
  });

  it("is no without an opt-in", () => {
    expect(
      mayWhatsApp({ phone: PHONE, whatsappOptInAt: null, whatsappOptOutAt: null }),
    ).toBe(false);
  });

  it("is no without a number, even when opted in", () => {
    for (const phone of [null, ""]) {
      expect(
        mayWhatsApp({ phone, whatsappOptInAt: T1, whatsappOptOutAt: null }),
      ).toBe(false);
    }
  });

  it("is no after an opt-out, and at the same instant", () => {
    expect(
      mayWhatsApp({ phone: PHONE, whatsappOptInAt: T1, whatsappOptOutAt: T2 }),
    ).toBe(false);
    expect(
      mayWhatsApp({ phone: PHONE, whatsappOptInAt: T1, whatsappOptOutAt: T1 }),
    ).toBe(false);
  });

  it("is yes again after a newer opt-in", () => {
    expect(
      mayWhatsApp({ phone: PHONE, whatsappOptInAt: T2, whatsappOptOutAt: T1 }),
    ).toBe(true);
  });

  it("is no for a missing user or odd values", () => {
    expect(mayWhatsApp(null)).toBe(false);
    expect(mayWhatsApp(undefined)).toBe(false);
    expect(mayWhatsApp({})).toBe(false);
    expect(
      mayWhatsApp({
        phone: PHONE,
        whatsappOptInAt: new Date("nonsense"),
        whatsappOptOutAt: null,
      }),
    ).toBe(false);
    expect(
      mayWhatsApp({
        phone: PHONE,
        whatsappOptInAt: "2026-12-08" as unknown as Date,
        whatsappOptOutAt: null,
      }),
    ).toBe(false);
    expect(
      mayWhatsApp({
        phone: PHONE,
        whatsappOptInAt: T2,
        whatsappOptOutAt: "x" as unknown as Date,
      }),
    ).toBe(false);
  });
});
