import { type Quote, type QuoteSummary, seesQuoteWorkings } from "@rl-one/domain";
import { MAX_PRINT_QUOTES } from "@/components/quotes/workflow/print-limit";
import { useAccess } from "@/lib/access";

/** Longest name a copy of several quotes gets before it falls back to the quote numbers. */
const MAX_FILE_NAME = 150;

/**
 * What Save as PDF names a customer copy: the quote number and its title ("CPP1001 - Duck
 * Box"), or the quote number alone when it has no title. A copy of several quotes names each
 * of them the same way ("CPP1001 - Duck Box, CPP1002 - Goose Box"), or only their numbers
 * when that would make too long a file name. Never the customer's name or their ref.
 */
export function quoteFileName(
  quotes: ReadonlyArray<Pick<Quote, "reference" | "title">>,
): string | undefined {
  const clean = (text: string | undefined) => text?.replace(/\s+/g, " ").trim() ?? "";
  const named = quotes
    .map((q) => [clean(q.reference), clean(q.title)].filter((part) => part !== "").join(" - "))
    .filter((name) => name !== "");
  const full = named.join(", ");
  const name =
    full.length <= MAX_FILE_NAME
      ? full
      : quotes
          .map((q) => clean(q.reference))
          .filter((ref) => ref !== "")
          .join(", ");
  return name === "" ? undefined : name;
}

/** What the print rules read from a quote (a full quote or a list row). */
export type PrintableQuote = Pick<
  QuoteSummary,
  "reference" | "customerCode" | "customerName" | "needsApproval" | "aiUnreviewed"
>;

/**
 * Why these quotes can't go on one customer's copy yet; empty when they can. The same rules
 * gate the print pages, ticking quotes on the quotes list and the customer's Quotes tab.
 */
export function printBlockers(quotes: ReadonlyArray<PrintableQuote>): ReadonlyArray<string> {
  const out: Array<string> = [];
  const refs = (qs: ReadonlyArray<PrintableQuote>) => qs.map((q) => q.reference).join(", ");
  const unapproved = quotes.filter((q) => q.needsApproval);
  if (unapproved.length > 0) {
    out.push(
      unapproved.length === 1
        ? `Quote ${unapproved[0]?.reference} needs approval before it goes to the customer. Submit it for approval first.`
        : `Quotes ${refs(unapproved)} need approval before they go to the customer.`,
    );
  }
  const unchecked = quotes.filter((q) => q.aiUnreviewed);
  if (unchecked.length > 0) {
    out.push(
      unchecked.length === 1
        ? `Quote ${unchecked[0]?.reference} was converted by AI and nobody has checked it yet. Open it and mark it checked first.`
        : `Quotes ${refs(unchecked)} were converted by AI and nobody has checked them yet.`,
    );
  }
  const customers = new Map<string, string>();
  for (const q of quotes) {
    if (q.customerCode !== null) customers.set(q.customerCode, q.customerName ?? q.customerCode);
  }
  if (customers.size > 1) {
    out.push(
      `One document is for one customer, and these quotes are for ${customers.size} different customers (${[
        ...customers.values(),
      ].join(", ")}). Pick quotes for one customer.`,
    );
  }
  const noCustomer = quotes.filter((q) => q.customerCode === null);
  if (noCustomer.length > 0) {
    out.push(
      noCustomer.length === 1
        ? `Quote ${noCustomer[0]?.reference} has no customer: pick the customer on the quote before printing it for them.`
        : `Quotes ${refs(noCustomer)} have no customer: pick the customer on each quote first.`,
    );
  }
  if (quotes.length > MAX_PRINT_QUOTES) {
    out.push(`One document holds at most ${MAX_PRINT_QUOTES} quotes.`);
  }
  return out;
}

/** Whether a quote can be put on a customer's copy with others: the print rules allow it. */
export const printableAlone = (q: PrintableQuote) => printBlockers([q]).length === 0;

/** Whether the signed-in user may print customer copies (see `WithQuotingContext`). */
export function useCanPrintQuotes(): boolean {
  const { can } = useAccess();
  return can("prices.view") && seesQuoteWorkings(can);
}
