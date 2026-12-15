import type { Code, StocktakeImportRow } from "@rl-one/domain";

/**
 * Splits one pasted row into cells. A row with a tab is a spreadsheet paste and splits on tabs
 * only, so "1,000" stays one cell; otherwise it splits on commas or semicolons, CSV-style, with
 * double-quoted fields ("1,000") kept whole and `""` read as a quote.
 */
export const splitCountRow = (line: string): ReadonlyArray<string> => {
  if (line.includes("\t")) return line.split("\t").map(unquote);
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
    } else if (ch === "," || ch === ";") {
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

/** A count, with thousands separators allowed: "1,000", "1 000", "2,500.5". */
const parseQuantity = (cell: string): number | null => {
  const cleaned = cell.replace(/[\s,]/g, "");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
};

/**
 * Rows of "code,quantity[,location]" pasted from a spreadsheet (tab separated) or exported by
 * a scanner that stores counts (comma or semicolon separated, quotes allowed). Rows that do
 * not read as a code and a count, such as a header row, are skipped.
 */
export const parseCountRows = (input: string): ReadonlyArray<StocktakeImportRow> =>
  input
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .flatMap((line) => {
      const [code = "", quantity = "", location = ""] = splitCountRow(line);
      const value = parseQuantity(quantity);
      if (code === "" || value === null) return [];
      return [
        {
          code,
          quantity: value,
          ...(location ? { locationCode: location as typeof Code.Type } : {}),
        },
      ];
    });
