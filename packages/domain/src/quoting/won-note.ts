/**
 * What the customer said yes to, noted when a quote is marked won: how many, their PO number and
 * when they want it, each on a line of its own above anything else typed. It is kept as the won
 * event's note, so it reads as written wherever the quote's history shows, and the convert
 * dialog starts from it.
 */
export interface WonAnswer {
  readonly quantity: number | null;
  /** "" when they gave none. */
  readonly customerPo: string;
  /** "YYYY-MM-DD"; null when they gave none. */
  readonly wantedBy: string | null;
  readonly note: string;
}

const QUANTITY = "Quantity: ";
const PO = "PO: ";
const WANTED = "Wanted by: ";

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export const wonNote = (answer: WonAnswer): string => {
  const [y = "", m = "", d = ""] = answer.wantedBy?.split("-") ?? [];
  return [
    ...(answer.quantity === null ? [] : [`${QUANTITY}${answer.quantity}`]),
    ...(oneLine(answer.customerPo) === "" ? [] : [`${PO}${oneLine(answer.customerPo)}`]),
    ...(d === "" ? [] : [`${WANTED}${m}/${d}/${y.slice(-2)}`]),
    ...(answer.note.trim() === "" ? [] : [answer.note.trim()]),
  ].join("\n");
};

/** Reads `wonNote` back. A note typed as plain words is all `note`. */
export const readWonNote = (text: string): WonAnswer => {
  const rest = text.trim().split("\n");
  const take = (start: string) =>
    rest[0]?.startsWith(start) ? rest.shift()!.slice(start.length).trim() : null;
  const quantity = take(QUANTITY);
  const customerPo = take(PO) ?? "";
  const date = take(WANTED);
  const [, m, d, y] = /^(\d\d)\/(\d\d)\/(\d\d)$/.exec(date ?? "") ?? [];
  const count = quantity === null ? 0 : Number(quantity);
  return {
    quantity: Number.isInteger(count) && count > 0 ? count : null,
    customerPo,
    wantedBy: y === undefined ? null : `20${y}-${m}-${d}`,
    note: rest.join("\n").trim(),
  };
};
