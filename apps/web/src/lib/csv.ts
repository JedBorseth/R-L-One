/**
 * CSV export for reports: RFC 4180 text (comma separated, CRLF line ends, fields quoted
 * when they hold a comma, quote or line break) that Excel opens directly.
 */

export type CsvValue = string | number | boolean | null | undefined;

const csvField = (value: CsvValue): string => {
  if (value === null || value === undefined) return "";
  const text =
    typeof value === "number" ? (Number.isFinite(value) ? String(value) : "") : String(value);
  // A leading =, +, - or @ makes a spreadsheet read text as a formula; numbers are fine.
  const safe = typeof value === "string" && /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** A header row and the data rows as CSV text. */
export const toCsv = (
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<CsvValue>>,
): string => `${[headers, ...rows].map((row) => row.map(csvField).join(",")).join("\r\n")}\r\n`;

/** Saves `csv` as a file named `filename` (a byte-order mark first, for Excel). */
export const downloadCsv = (filename: string, csv: string) => {
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};
