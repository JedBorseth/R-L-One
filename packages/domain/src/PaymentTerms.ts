/**
 * What payment terms ask for. Terms are free text on a customer or supplier: the days after
 * "net" win ("2% 10, net 30"), else a number of days ("45 days", "30 EOM"); cash terms are due at
 * once ("COD"). `fromMonthEnd` counts the days from the end of the invoice's month ("Net 30 EOM",
 * "Net 10th prox"). Terms naming no days give null: an invoice then has no due date.
 */
interface Terms {
  readonly days: number;
  readonly fromMonthEnd: boolean;
}

const MONTH_END =
  /\b(?:e\.?o\.?m\b\.?|(?:end|close) of (?:the )?month|month[- ]?end|prox(?:imo)?\b|(?:of )?(?:the )?(?:next|following) month)/;

const readTerms = (terms: string): Terms | null => {
  const text = terms.trim().toLowerCase();
  if (text === "") return null;
  const net = /\bnet\s*(\d{1,3})(?:st|nd|rd|th)?\b/.exec(text);
  if (net) {
    // Month end after "net", or before it on its own ("EOM net 30"); in "2% 10 EOM, net 30" it is
    // the discount's.
    const after = text.slice(net.index);
    const before = text.slice(0, net.index);
    const fromMonthEnd = MONTH_END.test(after) || (MONTH_END.test(before) && !/\d/.test(before));
    return { days: Number(net[1]), fromMonthEnd };
  }
  const fromMonthEnd = MONTH_END.test(text);
  const days =
    /\b(\d{1,3})\s*(?:days?|d)\b/.exec(text) ??
    (fromMonthEnd ? /\b(\d{1,3})(?:st|nd|rd|th)?\b(?!\s*%)/.exec(text) : null);
  if (days) return { days: Number(days[1]), fromMonthEnd };
  if (fromMonthEnd) return { days: 0, fromMonthEnd };
  if (/\b(cod|c\.o\.d\.?|cash|prepaid|pre-paid|pro ?forma|due on receipt|on receipt)\b/.test(text))
    return { days: 0, fromMonthEnd: false };
  return null;
};

/** The days payment terms give, from the invoice date or the end of its month; null for none. */
export const dueDays = (terms: string): number | null => readTerms(terms)?.days ?? null;

/** The day an invoice dated `invoiceDate` (yyyy-mm-dd) is due, or null when its terms name none. */
export const dueDate = (terms: string, invoiceDate: string): string | null => {
  const read = readTerms(terms);
  if (read === null) return null;
  const date = new Date(`${invoiceDate}T00:00:00Z`);
  // Day 0 of the next month is the last day of this one.
  if (read.fromMonthEnd) date.setUTCMonth(date.getUTCMonth() + 1, 0);
  date.setUTCDate(date.getUTCDate() + read.days);
  return date.toISOString().slice(0, 10);
};

/** How the terms are understood, for whoever types them: "" when they name no day. */
export const termsInWords = (terms: string): string => {
  const read = readTerms(terms);
  if (read === null) return "";
  const days = `${read.days} day${read.days === 1 ? "" : "s"}`;
  if (read.fromMonthEnd) {
    return read.days === 0
      ? "Due at the end of the invoice's month"
      : `Due ${days} after the end of the invoice's month`;
  }
  return read.days === 0 ? "Due on the invoice date" : `Due ${days} after the invoice date`;
};
