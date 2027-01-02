/**
 * Shared by the server's exports and the web app's list downloads so every file opens the same way
 * in Excel: RFC 4180 text. The web app adds a byte-order mark, which makes Excel read accents
 * correctly.
 */

export type CsvValue = string | number | boolean | null | undefined;

/**
 * Text Excel would change on opening: leading zeros ("00123") or a run of digits too long to keep
 * exactly (a 16-digit barcode). Written as `="00123"`, Excel shows it as it is. Only digits match,
 * so nothing else becomes a formula.
 */
const KEEP_AS_TEXT = /^(?:0\d+|\d{16,})$/;

/** Without the noise adding decimals leaves (178.07999999999998). */
const csvNumber = (value: number) =>
  Number.isFinite(value) ? String(Number(value.toFixed(8))) : "";

/** For totals: a unit price keeps the decimals it is set to. */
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

export const toCsv = (
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<CsvValue>>,
): string => `${[headers, ...rows].map((row) => row.map(csvField).join(",")).join("\r\n")}\r\n`;

export interface CsvColumn<T> {
  readonly header: string;
  readonly value: (row: T) => CsvValue;
}

export const csvOf = <T>(columns: ReadonlyArray<CsvColumn<T>>, rows: ReadonlyArray<T>): string =>
  toCsv(
    columns.map((c) => c.header),
    rows.map((row) => columns.map((c) => c.value(row))),
  );

export const yesNo = (flag: boolean): string => (flag ? "Yes" : "No");

/** `250` is 15.625, which a spreadsheet can sum. */
export const inchesOf16ths = (sixteenths: number): number => sixteenths / 16;
