import {
  type PriceCurrency,
  type Quote,
  type QuotePriceApproval,
  sameQuantity,
} from "@rl-one/domain";
import { unitPriceText } from "@rl-one/domain/quoting";
import { condensedTable } from "@/components/data-table/condensed";
import { PriceInput } from "@/components/price-input";
import { Checkbox } from "@/components/ui/checkbox";
import { useQuoteCurrency } from "@/lib/customer-currency";
import { dateTime, formatCadIn, formatInteger } from "@/lib/format";
import { foreignTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";

/** An approver's answer to one price as they type it. */
export interface PriceAnswer {
  readonly approved: boolean;
  /** The lowest price it may be sold at, as typed; blank sets none. */
  readonly minimum: string;
}

/** By quantity ("1000"); a price with no entry is approved with no minimum. */
export type PriceAnswers = Readonly<Record<string, PriceAnswer>>;

const APPROVED: PriceAnswer = { approved: true, minimum: "" };

/**
 * What `decideQuote` takes for the answers on screen, or why it can't: only the prices that say
 * something, so approving with nothing typed approves the whole quote.
 */
export const priceDecisions = (quote: Quote, answers: PriceAnswers) => {
  const prices: Array<{ quantity: number; approved: boolean; minUnitPrice?: number }> = [];
  for (const b of quote.breaks) {
    const answer = answers[String(b.quantity)] ?? APPROVED;
    if (!answer.approved) {
      prices.push({ quantity: b.quantity, approved: false });
      continue;
    }
    const typed = answer.minimum.trim().replace(/^\$/, "");
    if (typed === "") continue;
    const minUnitPrice = Number(typed);
    if (!(minUnitPrice > 0)) {
      return { problem: `The minimum at ${formatInteger(b.quantity)} is not a price.` };
    }
    prices.push({ quantity: b.quantity, approved: true, minUnitPrice });
  }
  return { prices };
};

/** An approver's answer to each price: approve it or not, and how low it may go. */
export function PriceAnswersTable({
  quote,
  answers,
  onChange,
}: {
  readonly quote: Quote;
  readonly answers: PriceAnswers;
  readonly onChange: (answers: PriceAnswers) => void;
}) {
  const currency = useQuoteCurrency(quote);
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className={cn("w-full text-sm", condensedTable)}>
        <thead className="text-muted-foreground bg-muted/50 text-xs">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Approve</th>
            <th className="px-3 py-2 text-right font-medium">Quantity</th>
            <th className="px-3 py-2 text-right font-medium">Price / pc</th>
            <th className="px-3 py-2 text-right font-medium">Minimum / pc</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {quote.breaks.map((b) => {
            const key = String(b.quantity);
            const answer = answers[key] ?? APPROVED;
            const at = formatInteger(b.quantity);
            const set = (patch: Partial<PriceAnswer>) =>
              onChange({ ...answers, [key]: { ...answer, ...patch } });
            return (
              <tr key={b.seq} className="border-t">
                <td className="px-3 py-1.5">
                  <Checkbox
                    checked={answer.approved}
                    onCheckedChange={(on) => set({ approved: on === true })}
                    aria-label={`Approve the price at ${at}`}
                  />
                </td>
                <td className="px-3 py-1.5 text-right">{at}</td>
                <td className="px-3 py-1.5 text-right">
                  {formatCadIn(b.unitPrice, currency, unitPriceText)}
                </td>
                <td className="px-3 py-1.5 [&>*]:ml-auto">
                  <PriceInput
                    twin={foreignTwin(currency)}
                    decimals={3}
                    stacked
                    value={answer.minimum}
                    onChange={(e) => set({ minimum: e.target.value })}
                    disabled={!answer.approved}
                    inputMode="decimal"
                    placeholder="none"
                    aria-label={`Minimum price at ${at}`}
                    className="h-7 w-24 text-right"
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const answerOf = (a: QuotePriceApproval, currency: PriceCurrency) =>
  !a.approved
    ? "not approved"
    : a.minUnitPrice === null
      ? "approved"
      : `approved, no lower than ${formatCadIn(a.minUnitPrice, currency, unitPriceText)}`;

/** The approver's answers on an approved quote, when they differ from price to price. */
export function PriceApprovals({ quote }: { readonly quote: Quote }) {
  const currency = useQuoteCurrency(quote);
  const answers = quote.priceApprovals;
  if (!answers.some((a) => !a.approved || a.minUnitPrice !== null)) return null;
  return (
    <ul aria-label="Approval of each price" className="text-sm">
      {answers.map((a) => {
        const now = quote.breaks.find((b) => sameQuantity(b.quantity, a.quantity));
        const moved =
          a.approved && a.unitPrice !== null && now?.unitPrice != null
            ? now.unitPrice !== a.unitPrice
            : false;
        return (
          <li
            key={a.quantity}
            title={`${a.decidedBy ?? "Approver"}, ${dateTime(a.decidedAt)}`}
            className={cn(!a.approved && "text-critical-ink")}
          >
            <span className="font-medium tabular-nums">{formatInteger(a.quantity)}</span>:{" "}
            {answerOf(a, currency)}
            {moved && ` (approved at ${formatCadIn(a.unitPrice, currency, unitPriceText)})`}
          </li>
        );
      })}
    </ul>
  );
}
