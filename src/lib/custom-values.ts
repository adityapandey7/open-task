// What a task holds for a custom field, and the filters on it (E08 S69): how a
// typed value is read and checked, how it is shown, and how a filter is written
// in the address (`cf.<fieldId>=...`), read back and put in words. Shared by the
// task page, the filter bar and the server, so all agree. Pure: no I/O.
import { composed } from "./client-work";
import { fullDay } from "./dates";
import type { FieldType } from "./custom-fields";
import { BLANK, CONTROL, PASTED } from "./sign-up";

export const VALUE_TEXT_MAX = 200;
export const DAY_FROM_YEAR = 2000;
export const DAY_TO_YEAR = 2099;
export const NUMBER_DIGITS = 12;
export const NUMBER_DECIMALS = 2;

/** A field as the value and filter code needs it. */
export interface ValueField {
  id: string;
  name: string;
  type: FieldType;
  options: { id: string; name: string; retired: boolean }[];
}

/** The key of a field's entries in the task history. */
export const customHistoryField = (fieldId: string) => `custom:${fieldId}`;
export const fieldOfHistory = (field: string): string | null =>
  field.startsWith("custom:") ? field.slice("custom:".length) : null;

// ---- Words ----

export const NOT_SET = "Not set";
export const ARCHIVED_OPTION = "archived option";

export const textTooLong = (name: string, count: number) =>
  `${name} must be ${VALUE_TEXT_MAX} characters or fewer. Remove ${count - VALUE_TEXT_MAX} ${
    count - VALUE_TEXT_MAX === 1 ? "character" : "characters"
  }.`;
export const TEXT_BLANK = "Enter a value or choose Clear value.";
export const NUMBER_NOT =
  "Enter a number, for example 150000 or 1250.50. Letters and words are not allowed.";
export const NUMBER_DECIMALS_MSG = "Enter a number with at most 2 decimals.";
export const NUMBER_LARGE = `That number is too large. Use at most ${NUMBER_DIGITS} digits.`;
export const DAY_MISSING = "That date does not exist. Enter a date such as 4 Jan 2027.";
export const DAY_UNREADABLE =
  "Enter the date as day month year, for example 4 Jan 2027.";
export const DAY_RANGE = `Choose a year from ${DAY_FROM_YEAR} to ${DAY_TO_YEAR}.`;
export const OPTION_ARCHIVED =
  "That option was archived. Choose one of the current options.";
export const OPTION_UNKNOWN = "Choose one of the current options.";

// ---- Numbers ----

export type NumberRead =
  | { status: "ok"; value: string }
  | { status: "invalid"; error: string };

/**
 * A typed number as the plain text that is stored: digits, an optional minus
 * and up to 2 decimals; thousands commas and spaces are accepted. "150,000"
 * becomes "150000", "1250.50" becomes "1250.5".
 */
export function readNumber(input: string): NumberRead {
  const text = input.trim().replace(/[,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return { status: "invalid", error: NUMBER_NOT };
  const negative = text.startsWith("-");
  const [whole, fraction = ""] = text.replace("-", "").split(".");
  const digits = whole.replace(/^0+(?=\d)/, "");
  if (digits.length > NUMBER_DIGITS) return { status: "invalid", error: NUMBER_LARGE };
  const decimals = fraction.replace(/0+$/, "");
  if (decimals.length > NUMBER_DECIMALS) {
    return { status: "invalid", error: NUMBER_DECIMALS_MSG };
  }
  const zero = digits === "0" && decimals === "";
  return {
    status: "ok",
    value: `${negative && !zero ? "-" : ""}${digits}${decimals ? `.${decimals}` : ""}`,
  };
}

/** "150000" as "150,000"; "1250.5" as "1,250.50". */
export function numberShown(value: string): string {
  const negative = value.startsWith("-");
  const [whole, fraction] = value.replace("-", "").split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const decimals = fraction === undefined ? "" : `.${fraction.padEnd(2, "0")}`;
  return `${negative ? "-" : ""}${grouped}${decimals}`;
}

// ---- Days ----

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const pad = (value: number) => String(value).padStart(2, "0");

export type DayRead =
  | { status: "ok"; value: string }
  | { status: "invalid"; error: string };

function monthOf(word: string): number | null {
  const lower = word.toLowerCase().replace(/\.$/, "");
  if (lower.length < 3) return null;
  const at = MONTHS.findIndex((name) => name.startsWith(lower));
  // "sept" is common; "mar" must not read as "march" only by luck, so a prefix
  // of at least 3 letters must match exactly one month.
  return at >= 0 && MONTHS.filter((name) => name.startsWith(lower)).length === 1
    ? at + 1
    : null;
}

/**
 * A typed day as YYYY-MM-DD: "2026-12-20", "20 Dec 2026", "Mon 4 Jan 2027" or
 * "4 January 2027". The year is 2000 to 2099 and the day must exist.
 */
export function readDay(input: string): DayRead {
  const text = input.trim().replace(/\s+/g, " ");
  let year: number;
  let month: number | null;
  let dayOfMonth: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const words =
    /^(?:[A-Za-z]+,? )?(\d{1,2}) ([A-Za-z]+\.?),? (\d{4})$/.exec(text);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    dayOfMonth = Number(iso[3]);
  } else if (words) {
    dayOfMonth = Number(words[1]);
    month = monthOf(words[2]);
    year = Number(words[3]);
  } else {
    return { status: "invalid", error: DAY_UNREADABLE };
  }
  if (month === null || month < 1 || month > 12 || dayOfMonth < 1) {
    return { status: "invalid", error: month === null ? DAY_UNREADABLE : DAY_MISSING };
  }
  if (year < DAY_FROM_YEAR || year > DAY_TO_YEAR) {
    return { status: "invalid", error: DAY_RANGE };
  }
  const value = `${year}-${pad(month)}-${pad(dayOfMonth)}`;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    return { status: "invalid", error: DAY_MISSING };
  }
  return { status: "ok", value };
}

/** "Mon 4 Jan 2027". */
export function dayShown(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getUTCDay()];
  return `${weekday} ${fullDay(date)}`;
}

/** "20 Dec 2026", the day in a chip. */
export function dayChip(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : fullDay(date);
}

// ---- Checking a value to store ----

export type ValueWrite =
  | { text: string }
  | { number: string }
  | { day: string }
  | { optionId: string };

export type ValueCheck =
  /** Not set: the stored value is removed. */
  | { status: "clear" }
  | { status: "ok"; write: ValueWrite; stored: string }
  | { status: "invalid"; error: string }
  /** Something the screen cannot produce. */
  | { status: "malformed" };

/** Text trimmed and cleaned as the database holds it. */
function cleanText(value: string): string | null {
  const composedText = composed(value.replace(PASTED, " "));
  if (typeof composedText !== "string") return null;
  const text = composedText.trim();
  if (CONTROL.test(text) || !text.isWellFormed()) return null;
  return text;
}

/**
 * Checks what a person typed or picked for one field. `null` clears the value.
 * Text is trimmed; text of only spaces is refused with a message (use Clear
 * value). A dropdown takes the id of an active option.
 */
export function checkValue(field: ValueField, input: unknown): ValueCheck {
  if (input === null) return { status: "clear" };
  if (typeof input !== "string") return { status: "malformed" };
  switch (field.type) {
    case "TEXT": {
      const text = cleanText(input);
      if (text === null) return { status: "malformed" };
      if (text.replace(BLANK, "") === "") {
        return { status: "invalid", error: TEXT_BLANK };
      }
      const count = [...text].length;
      if (count > VALUE_TEXT_MAX) {
        return { status: "invalid", error: textTooLong(field.name, count) };
      }
      return { status: "ok", write: { text }, stored: text };
    }
    case "NUMBER": {
      if (input.length > 60) return { status: "invalid", error: NUMBER_NOT };
      const read = readNumber(input);
      return read.status === "ok"
        ? { status: "ok", write: { number: read.value }, stored: read.value }
        : read;
    }
    case "DATE": {
      if (input.length > 60) return { status: "invalid", error: DAY_UNREADABLE };
      const read = readDay(input);
      return read.status === "ok"
        ? { status: "ok", write: { day: read.value }, stored: read.value }
        : read;
    }
    case "DROPDOWN": {
      const option = field.options.find((candidate) => candidate.id === input);
      if (!option) return { status: "invalid", error: OPTION_UNKNOWN };
      if (option.retired) return { status: "invalid", error: OPTION_ARCHIVED };
      return { status: "ok", write: { optionId: option.id }, stored: option.id };
    }
  }
}

/** A stored value as people read it; a dropdown names its option. */
export function valueShown(field: ValueField, stored: string): string {
  switch (field.type) {
    case "TEXT":
      return stored;
    case "NUMBER":
      return numberShown(stored);
    case "DATE":
      return dayShown(stored);
    case "DROPDOWN":
      return field.options.find((option) => option.id === stored)?.name ?? stored;
  }
}

// ---- Filters ----

export type CustomFilterValue =
  | { type: "TEXT"; contains: string }
  | { type: "NUMBER"; min: string | null; max: string | null }
  | { type: "DATE"; from: string | null; to: string | null }
  | { type: "DROPDOWN"; optionIds: string[] };

/**
 * How many saved views hold a custom field filter, and how many name each
 * field, from the views' stored query strings.
 */
export function viewsUsing(queries: readonly string[]): {
  views: number;
  byField: Record<string, number>;
} {
  const byField: Record<string, number> = {};
  let views = 0;
  for (const query of queries) {
    const ids = new Set<string>();
    for (const key of new URLSearchParams(query).keys()) {
      if (key.startsWith("cf.") && ID.test(key.slice(3))) ids.add(key.slice(3));
    }
    if (ids.size === 0) continue;
    views += 1;
    for (const id of ids) byField[id] = (byField[id] ?? 0) + 1;
  }
  return { views, byField };
}

/** A filter as the data layer takes it: one condition on one field. */
export type CustomConditionPlain =
  | { fieldId: string; kind: "text"; contains: string }
  | { fieldId: string; kind: "number"; min?: string; max?: string }
  | { fieldId: string; kind: "date"; from?: string; to?: string }
  | { fieldId: string; kind: "options"; optionIds: string[] };

export function conditionOf(
  fieldId: string,
  filter: CustomFilterValue,
): CustomConditionPlain {
  switch (filter.type) {
    case "TEXT":
      return { fieldId, kind: "text", contains: filter.contains };
    case "NUMBER":
      return {
        fieldId,
        kind: "number",
        ...(filter.min !== null && { min: filter.min }),
        ...(filter.max !== null && { max: filter.max }),
      };
    case "DATE":
      return {
        fieldId,
        kind: "date",
        ...(filter.from !== null && { from: filter.from }),
        ...(filter.to !== null && { to: filter.to }),
      };
    case "DROPDOWN":
      return { fieldId, kind: "options", optionIds: filter.optionIds };
  }
}

/** The longest value of one `cf.` parameter we read: 30 options of 36 characters. */
export const FILTER_VALUE_MAX = 1200;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const compare = (a: string, b: string) => Number(a) - Number(b);

/** Why a typed filter cannot apply, as the popover says it. */
export interface FilterInput {
  contains?: string;
  min?: string;
  max?: string;
  from?: string;
  to?: string;
}

export type FilterRead =
  | { status: "ok"; filter: CustomFilterValue | null }
  | { status: "invalid"; errors: Partial<Record<keyof FilterInput, string>> };

/**
 * The popover's inputs as a filter: all empty is "no filter" (null). Each bad
 * input has its own message, in words.
 */
export function readFilterInput(
  field: Pick<ValueField, "name" | "type">,
  input: FilterInput,
): FilterRead {
  const errors: Partial<Record<keyof FilterInput, string>> = {};
  switch (field.type) {
    case "TEXT": {
      const text = cleanText(input.contains ?? "") ?? "";
      if (text === "") return { status: "ok", filter: null };
      if ([...text].length > VALUE_TEXT_MAX) {
        return {
          status: "invalid",
          errors: { contains: `Use ${VALUE_TEXT_MAX} characters or fewer.` },
        };
      }
      return { status: "ok", filter: { type: "TEXT", contains: text } };
    }
    case "NUMBER": {
      let min: string | null = null;
      let max: string | null = null;
      if ((input.min ?? "").trim() !== "") {
        const read = readNumber(input.min as string);
        if (read.status === "ok") min = read.value;
        else errors.min = "Min must be a number, for example 50000.";
      }
      if ((input.max ?? "").trim() !== "") {
        const read = readNumber(input.max as string);
        if (read.status === "ok") max = read.value;
        else errors.max = "Max must be a number, for example 200000.";
      }
      if (!errors.min && !errors.max && min !== null && max !== null && compare(min, max) > 0) {
        errors.min = "Min can't be larger than Max.";
        errors.max = "Min can't be larger than Max.";
      }
      if (errors.min || errors.max) return { status: "invalid", errors };
      return {
        status: "ok",
        filter: min === null && max === null ? null : { type: "NUMBER", min, max },
      };
    }
    case "DATE": {
      let from: string | null = null;
      let to: string | null = null;
      if ((input.from ?? "").trim() !== "") {
        const read = readDay(input.from as string);
        if (read.status === "ok") from = read.value;
        else errors.from = "Enter a date such as 20 Dec 2026.";
      }
      if ((input.to ?? "").trim() !== "") {
        const read = readDay(input.to as string);
        if (read.status === "ok") to = read.value;
        else errors.to = "Enter a date such as 20 Dec 2026.";
      }
      if (!errors.from && !errors.to && from !== null && to !== null && from > to) {
        errors.from = "From can't be after To.";
        errors.to = "From can't be after To.";
      }
      if (errors.from || errors.to) return { status: "invalid", errors };
      return {
        status: "ok",
        filter: from === null && to === null ? null : { type: "DATE", from, to },
      };
    }
    case "DROPDOWN":
      return { status: "ok", filter: null };
  }
}

/** The address value of a filter: `nova`, `50000..200000`, `a,b`. */
export function filterText(filter: CustomFilterValue): string {
  switch (filter.type) {
    case "TEXT":
      return filter.contains;
    case "NUMBER":
      return `${filter.min ?? ""}..${filter.max ?? ""}`;
    case "DATE":
      return `${filter.from ?? ""}..${filter.to ?? ""}`;
    case "DROPDOWN":
      return [...filter.optionIds].sort().join(",");
  }
}

/**
 * The filter an address value means for a field of this type, or null when it
 * is not one (a hand-typed `abc` for a number, a reversed range).
 */
export function readFilterText(
  type: FieldType,
  text: string,
): CustomFilterValue | null {
  if (text.length === 0 || text.length > FILTER_VALUE_MAX) return null;
  switch (type) {
    case "TEXT": {
      const clean = cleanText(text);
      return clean && clean !== "" && [...clean].length <= VALUE_TEXT_MAX
        ? { type, contains: clean }
        : null;
    }
    case "NUMBER": {
      const parts = text.split("..");
      if (parts.length !== 2) return null;
      const [a, b] = parts.map((part) => (part === "" ? null : readNumber(part)));
      if ((a && a.status !== "ok") || (b && b.status !== "ok")) return null;
      const min = a?.status === "ok" ? a.value : null;
      const max = b?.status === "ok" ? b.value : null;
      if (min === null && max === null) return null;
      if (min !== null && max !== null && compare(min, max) > 0) return null;
      return { type, min, max };
    }
    case "DATE": {
      const parts = text.split("..");
      if (parts.length !== 2) return null;
      const [a, b] = parts.map((part) => (part === "" ? null : readDay(part)));
      if ((a && a.status !== "ok") || (b && b.status !== "ok")) return null;
      const from = a?.status === "ok" ? a.value : null;
      const to = b?.status === "ok" ? b.value : null;
      if (from === null && to === null) return null;
      if (from !== null && to !== null && from > to) return null;
      return { type, from, to };
    }
    case "DROPDOWN": {
      const ids = text.split(",");
      if (ids.length > 30 || !ids.every((id) => ID.test(id))) return null;
      return { type, optionIds: [...new Set(ids)].sort() };
    }
  }
}

/**
 * The words of a filter after the field's name, for a chip or a view's line:
 * "contains" with "nova"; "" with "50,000 to 200,000". Splits into a label
 * suffix and the value.
 */
export function filterWords(
  field: Pick<ValueField, "type" | "options">,
  filter: CustomFilterValue,
): { suffix: string; value: string } {
  switch (filter.type) {
    case "TEXT":
      return { suffix: " contains", value: filter.contains };
    case "NUMBER": {
      const min = filter.min === null ? null : numberShown(filter.min);
      const max = filter.max === null ? null : numberShown(filter.max);
      return {
        suffix: "",
        value:
          min !== null && max !== null
            ? `${min} to ${max}`
            : min !== null
              ? `${min} or more`
              : `${max} or less`,
      };
    }
    case "DATE": {
      const from = filter.from === null ? null : dayChip(filter.from);
      const to = filter.to === null ? null : dayChip(filter.to);
      return {
        suffix: "",
        value:
          from !== null && to !== null
            ? `${from} to ${to}`
            : from !== null
              ? `from ${from}`
              : `until ${to}`,
      };
    }
    case "DROPDOWN":
      return {
        suffix: "",
        value: filter.optionIds
          .map((id) => {
            const option = field.options.find((candidate) => candidate.id === id);
            if (!option) return null;
            return option.retired ? `${option.name} (${ARCHIVED_OPTION})` : option.name;
          })
          .filter((name): name is string => name !== null)
          .join(", "),
      };
  }
}
