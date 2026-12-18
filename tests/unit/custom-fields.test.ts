// E08 S68: custom field definition rules. Pure.
import { describe, expect, it } from "vitest";
import {
  checkField,
  counterText,
  fieldMeta,
  MAX_FIELDS,
  MAX_OPTIONS,
  NAME_MAX,
  nameKey,
  shifted,
  summaryTitle,
} from "../../src/lib/custom-fields";

const opts = (...names: string[]) => names.map((name) => ({ id: null, name }));

describe("checkField", () => {
  it("accepts each type and trims and composes the name", () => {
    expect(checkField({ name: "  PO   number ", type: "TEXT", creating: true })).toEqual({
      status: "ok",
      name: "PO number",
      type: "TEXT",
      options: [],
    });
    for (const type of ["NUMBER", "DATE"]) {
      expect(checkField({ name: "X", type, creating: true }).status).toBe("ok");
    }
    expect(
      checkField({ name: "Format", type: "DROPDOWN", options: opts("A", "B"), creating: true }),
    ).toMatchObject({ status: "ok", options: [{ name: "A" }, { name: "B" }] });
  });

  it("ignores options sent with a non-dropdown type", () => {
    expect(
      checkField({ name: "X", type: "TEXT", options: opts("", ""), creating: true }),
    ).toMatchObject({ status: "ok", options: [] });
  });

  it("says what is wrong with the name", () => {
    const empty = checkField({ name: " ", type: "TEXT", creating: true });
    expect(empty).toMatchObject({
      status: "invalid",
      problems: { name: "Enter a name for the field." },
    });
    const long = checkField({ name: "a".repeat(NAME_MAX + 19), type: "TEXT", creating: true });
    expect(long).toMatchObject({
      status: "invalid",
      problems: { name: `Use 60 characters or fewer. This name has ${NAME_MAX + 19}.` },
    });
    // Counted in characters, not UTF-16 units.
    expect(
      checkField({ name: "\u{1F600}".repeat(NAME_MAX), type: "TEXT", creating: true }).status,
    ).toBe("ok");
  });

  it("lists every problem in page order with the option's number", () => {
    const check = checkField({
      name: "",
      type: "DROPDOWN",
      options: opts("Seasonal", "", "seasonal", "q".repeat(61)),
      creating: true,
    });
    expect(check.status).toBe("invalid");
    if (check.status !== "invalid") return;
    expect(check.problems.summary.map((line) => line.text)).toEqual([
      "Enter a name for the field.",
      "Option 2 is empty. Enter a name or remove it.",
      "Option 3 is the same as option 1.",
      "Option 4 is too long.",
    ]);
    expect(summaryTitle(4, "create")).toBe("Fix 4 things to create this field.");
    expect(summaryTitle(1, "save")).toBe("Fix 1 thing to save this field.");
  });

  it("needs one option to create but none to save, and caps at 30", () => {
    expect(
      checkField({ name: "X", type: "DROPDOWN", options: [], creating: true }),
    ).toMatchObject({ status: "invalid", problems: { options: "Add at least one option." } });
    expect(
      checkField({ name: "X", type: "DROPDOWN", options: [], creating: false }).status,
    ).toBe("ok");
    const many = opts(...Array.from({ length: MAX_OPTIONS + 1 }, (_, n) => `O${n}`));
    expect(
      checkField({ name: "X", type: "DROPDOWN", options: many, creating: true }).status,
    ).toBe("invalid");
    expect(
      checkField({ name: "X", type: "DROPDOWN", options: many.slice(1), creating: true }).status,
    ).toBe("ok");
  });

  it("calls what a form cannot send malformed", () => {
    expect(checkField({ name: 5, type: "TEXT", creating: true }).status).toBe("malformed");
    expect(checkField({ name: "X", type: "FORMULA", creating: true }).status).toBe("malformed");
    expect(
      checkField({ name: "X", type: "DROPDOWN", options: "no", creating: true }).status,
    ).toBe("malformed");
    expect(
      checkField({ name: "X", type: "DROPDOWN", options: [null], creating: true }).status,
    ).toBe("malformed");
    expect(checkField({ name: "a\u0000b", type: "TEXT", creating: true }).status).toBe("malformed");
  });
});

describe("wording and order", () => {
  it("compares names ignoring case", () => {
    expect(nameKey("Campaign TYPE")).toBe(nameKey("campaign type"));
  });

  it("describes a row and the counter", () => {
    expect(fieldMeta({ type: "DROPDOWN", options: 4, tasks: 38 })).toBe("4 options · on 38 tasks");
    expect(fieldMeta({ type: "DROPDOWN", options: 1, tasks: 1 })).toBe("1 option · on 1 task");
    expect(fieldMeta({ type: "TEXT", options: 0, tasks: 0 })).toBe("on 0 tasks");
    expect(counterText(6)).toBe(`6 of ${MAX_FIELDS} fields`);
  });

  it("shifts one place and not past the ends", () => {
    expect(shifted(["a", "b", "c"], 2, -1)).toEqual(["a", "b", "c"].toSpliced(1, 2, "c", "b"));
    expect(shifted(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(shifted(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
  });
});
