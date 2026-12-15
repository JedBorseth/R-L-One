/**
 * When an invoice is due, from the customer's payment terms. Terms are free text on the
 * customer ("Net 30", "2% 10, net 30", "45 days", "COD"): the days after "net" win, else a
 * number of days; cash terms are due on the invoice date. Terms naming no days give null,
 * and the invoice prints the terms without a due date.
 */
export const dueDays = (terms: string): number | null => {
  const text = terms.trim().toLowerCase();
  if (text === "") return null;
  const net = /\bnet\s*(\d{1,3})\b/.exec(text);
  if (net) return Number(net[1]);
  const days = /\b(\d{1,3})\s*(?:days?|d)\b/.exec(text);
  if (days) return Number(days[1]);
  if (/\b(cod|c\.o\.d\.?|cash|prepaid|pre-paid|pro ?forma|due on receipt|on receipt)\b/.test(text))
    return 0;
  return null;
};

/** `invoiceDate` (yyyy-mm-dd) plus the terms' days, or null when the terms name none. */
export const dueDate = (terms: string, invoiceDate: string): string | null => {
  const days = dueDays(terms);
  if (days === null) return null;
  const date = new Date(`${invoiceDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
