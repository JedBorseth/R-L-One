/** Longest file name we make, so it still saves inside a deep folder on Windows. */
const MAX_FILE_NAME = 120;

/** Most items named in a file name; the rest are counted. */
const ITEMS_NAMED = 2;

/**
 * A file's name from its parts, "PO 123 - Invoice 500123 - 2026-12-30": blank parts are left out,
 * and what Windows or a Mac refuses in a name (`\ / : * ? " < > |`) becomes a hyphen. Too long, and
 * the first part, the only one with no set length, is cut.
 */
export const fileNameOf = (first: string, ...rest: ReadonlyArray<string>) => {
  const safe = (part: string) =>
    part
      .replace(/[\\/:*?"<>|]|\p{Cc}/gu, "-")
      .replace(/\s+/g, " ")
      .trim();
  const tail = rest.map(safe).filter(Boolean).join(" - ");
  const head = safe(first)
    .slice(0, Math.max(0, MAX_FILE_NAME - tail.length))
    .trim();
  return [head, tail].filter(Boolean).join(" - ");
};

/** Each value once: "ZZ1", "ZZ1, ZZ2", "ZZ1, ZZ2 +3". */
export const namedInFile = (values: ReadonlyArray<string>) => {
  const each = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  const more = each.length - ITEMS_NAMED;
  return `${each.slice(0, ITEMS_NAMED).join(", ")}${more > 0 ? ` +${more}` : ""}`;
};
