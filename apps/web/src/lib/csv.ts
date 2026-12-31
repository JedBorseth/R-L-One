/**
 * CSV downloads. The text comes from `@rl-one/domain`'s `toCsv`/`csvOf`, which the server's
 * exports use too, so every file opens the same way in Excel.
 */

export { type CsvColumn, type CsvValue, cents, csvOf, toCsv, yesNo } from "@rl-one/domain";

/** Saves `csv` as a file named `filename` (a byte-order mark first, for Excel). */
export const downloadCsv = (filename: string, csv: string) => {
  const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};
