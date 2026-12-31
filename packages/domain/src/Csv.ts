/**
 * CSV for exports and downloads, shared by the server's exports and the web app's list
 * downloads so every file RL One writes opens the same way in Excel: RFC 4180 text (comma
 * separated, CRLF line ends, a field quoted when it holds a comma, quote or line break).
 * The web app saves it as UTF-8 with a byte-order mark, which is what makes Excel read
 * accents (Montréal, Société) correctly.
 */

export type CsvValue = string | number | boolean | null | undefined;

/**
 * Text Excel would change on opening: a number with leading zeros ("00123", which it would
 * read as 123) or a run of digits too long to keep exactly (a 16-digit barcode). Written as
 * `="00123"`, Excel shows the text as it is. Only digits match, so nothing else becomes a
 * formula.
 */
const KEEP_AS_TEXT = /^(?:0\d+|\d{16,})$/;

/** A number without the noise adding decimals leaves (178.07999999999998), to eight places. */
const csvNumber = (value: number) =>
  Number.isFinite(value) ? String(Number(value.toFixed(8))) : "";

/**
 * An amount of money for a file, to the cent. A total worked out from a quantity and a price has
 * more decimals than money does (12.34567891); a unit price keeps the ones it is set to.
 */
export const cents = <T extends CsvValue>(amount: T): T | number =>
  typeof amount === "number" ? Math.round(amount * 100) / 100 : amount;

const csvField = (value: CsvValue): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" && KEEP_AS_TEXT.test(value)) return `"=""${value}"""`;
  const text = typeof value === "number" ? csvNumber(value) : String(value);
  // A leading =, +, - or @ makes a spreadsheet read text as a formula; numbers are fine.
  const safe = typeof value === "string" && /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** A header row and the data rows as CSV text. */
export const toCsv = (
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<CsvValue>>,
): string => `${[headers, ...rows].map((row) => row.map(csvField).join(",")).join("\r\n")}\r\n`;

/** One column of an export: its heading and how a row fills it. */
export interface CsvColumn<T> {
  readonly header: string;
  readonly value: (row: T) => CsvValue;
}

/** `rows` as CSV with one column per entry of `columns`, in that order. */
export const csvOf = <T>(columns: ReadonlyArray<CsvColumn<T>>, rows: ReadonlyArray<T>): string =>
  toCsv(
    columns.map((c) => c.header),
    rows.map((row) => columns.map((c) => c.value(row))),
  );

/** "Yes" or "No", for a flag column. */
export const yesNo = (flag: boolean): string => (flag ? "Yes" : "No");

/** Sixteenths of an inch as decimal inches (`250` is 15.625), the way a spreadsheet sums them. */
export const inchesOf16ths = (sixteenths: number): number => sixteenths / 16;
