import { Code, NonNegative, type StocktakeImportRow, type StocktakeLine } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { qty } from "@/lib/format";

/**
 * Reads a file of counts: rows pasted from a spreadsheet, a scanner's file, or the count list
 * RL One exports with its Counted column filled in. Every row of the file ends up in `rows` or
 * in `skipped` with the reason, so no count is dropped without saying so.
 */

/** A row to import, with where it came from. */
export interface CountRow {
  /** The row's number in the file, as a spreadsheet numbers it: the headings are a row too. */
  readonly row: number;
  /** The row as it was in the file, to correct and import again. */
  readonly text: string;
  readonly values: StocktakeImportRow;
}

/** A row that can't be imported, and why. */
export interface SkippedRow {
  readonly row: number;
  readonly text: string;
  readonly code: string;
  readonly quantity: string;
  readonly reason: string;
}

export interface CountFile {
  readonly rows: ReadonlyArray<CountRow>;
  readonly skipped: ReadonlyArray<SkippedRow>;
  /** Rows in the file, without its headings and empty rows. */
  readonly total: number;
  /** The headings row, when the file has one. */
  readonly headings: string | null;
}

/** A cell in quotes, up to the comma, tab or line end after it; it may hold line breaks. */
const QUOTED = /"(?:[^"]|"")*"(?=[^\S\t\r\n]*(?:[,;\t\r\n]|$))/y;

/** The file's rows. A line break inside a quoted cell is part of the cell, not a new row. */
const splitRecords = (input: string): ReadonlyArray<string> => {
  const records: Array<string> = [];
  let start = 0;
  let cellStart = true;
  for (let i = 0; i < input.length; ) {
    const ch = input[i];
    if (cellStart && ch === '"') {
      QUOTED.lastIndex = i;
      const quoted = QUOTED.exec(input);
      if (quoted) i += quoted[0].length;
      else i++;
      cellStart = false;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      records.push(input.slice(start, i));
      i += ch === "\r" && input[i + 1] === "\n" ? 2 : 1;
      start = i;
      cellStart = true;
      continue;
    }
    if (ch === "," || ch === ";" || ch === "\t") cellStart = true;
    else if (ch !== " ") cellStart = false;
    i++;
  }
  records.push(input.slice(start));
  return records;
};

/**
 * Splits one row into cells. A row with a tab is a spreadsheet paste and splits on tabs only, so
 * "1,000" stays one cell; otherwise it splits on commas or semicolons, CSV-style, with
 * double-quoted fields ("1,000") kept whole and `""` read as a quote. With `delimiter`, it splits
 * on that alone: a description in an exported list may hold a semicolon.
 */
export const splitCountRow = (line: string, delimiter?: string): ReadonlyArray<string> => {
  if (delimiter === "\t" || (delimiter === undefined && line.includes("\t"))) {
    return line.split("\t").map(unquote);
  }
  const cells: Array<string> = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (delimiter === undefined ? ch === "," || ch === ";" : ch === delimiter) {
      cells.push(cell.trim());
      cell = "";
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
};

const unquote = (cell: string) => {
  const trimmed = cell.trim();
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1).replace(/""/g, '"').trim()
    : trimmed;
};

/** A cell as it was before the export guarded it from Excel: `="00123"` and `'-5` (`toCsv`). */
const plain = (cell: string) =>
  (/^="(.*)"$/s.exec(cell)?.[1] ?? cell).replace(/^'(?=[=+\-@])/, "").trim();

/**
 * A quantity as typed, with thousands separators allowed: "1,000", "1 000", "2,500.5". `null`
 * for anything else: "433 sheets", "-5", and "1,5", which could be 15 or 1.5.
 */
export const parseQuantity = (text: string): number | null => {
  const value = text.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\s\d{3})+)(?:\.\d+)?$/.test(value)) return null;
  const quantity = Number(value.replace(/[\s,]/g, ""));
  return isQuantity(quantity) ? quantity : null;
};

const isQuantity = Schema.is(NonNegative);
const isLocation = Schema.is(Code);

/** Headings a file of counts may use, in the order they are looked for. */
const HEADINGS = {
  pallet: ["pallet", "pallet no", "pallet number"],
  part: ["part", "part no", "part number", "part or pallet", "part or pallet number", "item"],
  code: ["code"],
  quantity: ["counted", "count", "quantity counted", "quantity", "qty"],
  location: ["location", "bin"],
} as const;

interface Columns {
  /** Where the part or pallet number is: the first of these with something in it. */
  readonly code: ReadonlyArray<number>;
  readonly quantity: number;
  readonly location: number;
  /** The export's own headings: Counted is the line's whole count, beside Book. */
  readonly wholeLine: boolean;
}

const BY_POSITION: Columns = { code: [0], quantity: 1, location: 2, wholeLine: false };

/** The columns a headings row names; `null` when it isn't one. */
const readHeadings = (cells: ReadonlyArray<string>): Columns | null => {
  const names = cells.map((cell) => cell.toLowerCase().replace(/[.#:]/g, "").trim());
  const find = (options: ReadonlyArray<string>) =>
    options.map((name) => names.indexOf(name)).find((at) => at >= 0) ?? -1;
  const code = [HEADINGS.pallet, HEADINGS.part, HEADINGS.code].map(find).filter((at) => at >= 0);
  const quantity = find(HEADINGS.quantity);
  if (code.length === 0 || quantity < 0) return null;
  return {
    code,
    quantity,
    location: find(HEADINGS.location),
    wholeLine: names[quantity] === "counted" && names.includes("book"),
  };
};

const delimiterOf = (line: string) =>
  line.includes("\t") ? "\t" : line.split(";").length > line.split(",").length ? ";" : ",";

export const readCountFile = (input: string): CountFile => {
  const records = splitRecords(input.replace(/^\uFEFF/, ""));
  const rows: Array<CountRow> = [];
  const skipped: Array<SkippedRow> = [];
  let columns: Columns | null = null;
  let delimiter: string | undefined;
  let headings: string | null = null;

  for (const [index, text] of records.entries()) {
    if (splitCountRow(text, delimiter).every((cell) => cell === "")) continue;
    if (columns === null) {
      const own = delimiterOf(text);
      const named = readHeadings(splitCountRow(text, own));
      columns = named ?? BY_POSITION;
      if (named) {
        headings = text;
        delimiter = own;
        continue;
      }
    }
    const { code: codeAt, quantity: quantityAt, location: locationAt, wholeLine } = columns;
    const cells = splitCountRow(text, delimiter).map(plain);
    const code = codeAt.map((at) => cells[at] ?? "").find((cell) => cell !== "") ?? "";
    const typed = cells[quantityAt] ?? "";
    const location = cells[locationAt] ?? "";
    const quantity = parseQuantity(typed);
    const reason =
      code === ""
        ? "No part or pallet number"
        : typed === ""
          ? "No count"
          : /^-\s*\d/.test(typed)
            ? "A count can't be less than zero"
            : quantity === null
              ? `“${typed}” isn't a plain number`
              : location !== "" && !isLocation(location)
                ? `“${location}” isn't a location code`
                : null;
    const row = index + 1;
    if (reason !== null || quantity === null) {
      skipped.push({ row, text, code, quantity: typed, reason: reason ?? "" });
    } else {
      rows.push({
        row,
        text,
        values: {
          code,
          quantity,
          ...(isLocation(location) ? { locationCode: location } : {}),
          ...(wholeLine ? { wholeLine: true } : {}),
        },
      });
    }
  }
  return { rows, skipped, total: rows.length + skipped.length, headings };
};

/**
 * Leaves out the rows of an exported count list whose line is already counted: its Counted
 * column holds the counts entered so far, and importing them would count that stock twice.
 */
export const leaveOutCounted = (
  file: CountFile,
  lines: ReadonlyArray<Pick<StocktakeLine, "partNo" | "locationCode" | "countedQty">>,
): CountFile => {
  const key = (partNo: string, location: string) => `${partNo.toUpperCase()}\n${location}`;
  const counted = new Map(
    lines.flatMap((l) =>
      l.countedQty === null ? [] : [[key(l.partNo, l.locationCode), l.countedQty] as const],
    ),
  );
  const rows: Array<CountRow> = [];
  const skipped = [...file.skipped];
  for (const row of file.rows) {
    const { code, quantity, locationCode, wholeLine } = row.values;
    const already = wholeLine ? counted.get(key(code, locationCode ?? "")) : undefined;
    if (already === undefined) rows.push(row);
    else {
      skipped.push({
        row: row.row,
        text: row.text,
        code,
        quantity: qty(quantity),
        reason:
          already === quantity
            ? "Already counted"
            : `Already counted as ${qty(already)}: click its Counted figure to correct it`,
      });
    }
  }
  return { ...file, rows, skipped: skipped.sort((a, b) => a.row - b.row) };
};
