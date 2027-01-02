import { useAtomValue } from "@effect/atom-react";
import type { Quote } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, ArrowRightIcon, type LucideIcon, XIcon } from "lucide-react";
import { Choice } from "@/components/choice";
import { ExpiredNotice } from "@/components/quotes/expired-notice";
import { QuoteCustomerCopy } from "@/components/quotes/pdf/quote-pdf-view";
import { MAX_PRINT_QUOTES } from "@/components/quotes/workflow/print-limit";
import {
  BackToQuotes,
  Blocked,
  CustomerCopyOf,
  PrintShell,
} from "@/components/quotes/workflow/print-page";
import { printableAlone } from "@/components/quotes/workflow/print-rules";
import { Button } from "@/components/ui/button";
import { onlyParams } from "@/lib/search-params";
import { customerQuotesQuery } from "@/rpc/quote-workflow";

/**
 * The customer's copies of several quotes of one customer as one PDF (rl-erp's multi-item quote
 * PDF), each quote starting a new page: `/quotes/print?nos=10001,10002`. Items can be added
 * from the customer's other quotes, moved and removed; quotes that still need approval are
 * refused.
 */

interface PrintSearch {
  /** Comma-separated quote numbers, in document order. */
  readonly nos?: string;
}

/** "10001,10002" (or 10001, or ["10001"]) → [10001, 10002]: positive whole numbers, no repeats. */
const parseNos = (raw: unknown): ReadonlyArray<number> => {
  const parts = Array.isArray(raw) ? raw.map(String) : String(raw ?? "").split(/[\s,]+/);
  const out: Array<number> = [];
  for (const p of parts) {
    const n = Number(p);
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out.slice(0, MAX_PRINT_QUOTES);
};

export const Route = createFileRoute("/_staff/quotes/print")({
  validateSearch: onlyParams((search: Record<string, unknown>): PrintSearch => {
    const nos = parseNos(search.nos);
    return nos.length > 0 ? { nos: nos.join(",") } : {};
  }),
  component: QuotesPrintPage,
});

function QuotesPrintPage() {
  const { nos: raw } = Route.useSearch();
  const nos = parseNos(raw);
  if (nos.length === 0) {
    return (
      <PrintShell title="Customer copy" back={<BackToQuotes />}>
        <Blocked
          reasons={[
            "No quotes picked. Tick quotes for one customer on the quotes list (or on the customer's Quotes tab) and choose “Print together”, or open a quote's customer copy and choose “Add more quotes from this customer”.",
          ]}
        />
      </PrintShell>
    );
  }
  const title = nos.length === 1 ? `Quote ${nos[0]}` : `${nos.length} quotes`;
  return (
    <CustomerCopyOf nos={nos} title={title} back={<BackToQuotes />}>
      {(quotes, ctx, blockers) =>
        blockers.length > 0 ? (
          <PrintShell title={`${title} · customer copy`} back={<BackToQuotes />}>
            <ItemsBar quotes={quotes} />
            <Blocked reasons={blockers} />
          </PrintShell>
        ) : (
          <QuoteCustomerCopy
            quotes={quotes}
            ctx={ctx}
            title={`${title} · customer copy`}
            back={<BackToQuotes />}
          >
            {quotes.map((q) => (
              <ExpiredNotice key={q.quoteNo} quote={q} />
            ))}
            <ItemsBar quotes={quotes} />
          </QuoteCustomerCopy>
        )
      }
    </CustomerCopyOf>
  );
}

const tool = (label: string, Icon: LucideIcon, disabled: boolean, onClick: () => void) => (
  <Button variant="ghost" size="icon-xs" aria-label={label} disabled={disabled} onClick={onClick}>
    <Icon />
  </Button>
);

/** The document's items: reorder, remove, and add the customer's other quotes. */
function ItemsBar({ quotes }: { readonly quotes: ReadonlyArray<Quote> }) {
  const navigate = useNavigate();
  const nos = quotes.map((q) => q.quoteNo);
  const go = (next: ReadonlyArray<number>) =>
    void navigate({
      to: "/quotes/print",
      search: next.length > 0 ? { nos: next.join(",") } : {},
      replace: true,
    });
  const move = (i: number, by: -1 | 1) => {
    const next = [...nos];
    const [n] = next.splice(i, 1);
    if (n === undefined) return;
    next.splice(i + by, 0, n);
    go(next);
  };
  const customerCode = quotes.find((q) => q.customerCode !== null)?.customerCode ?? null;

  return (
    <div className="bg-card shadow-card flex flex-col gap-3 rounded-xl p-4 print:hidden">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-sm">Items:</span>
        {quotes.map((q, i) => (
          <span
            key={q.quoteNo}
            className="bg-muted inline-flex h-8 items-center gap-0.5 rounded-full pr-1 pl-3 text-sm"
          >
            <Link
              to="/quotes/$quoteNo"
              params={{ quoteNo: String(q.quoteNo) }}
              className="mr-1 font-mono text-[12.5px] font-medium hover:underline"
              title={q.title}
            >
              {q.reference}
            </Link>
            {tool(`Move quote ${q.reference} earlier`, ArrowLeftIcon, i === 0, () => move(i, -1))}
            {tool(`Move quote ${q.reference} later`, ArrowRightIcon, i === quotes.length - 1, () =>
              move(i, 1),
            )}
            {/* A part takes the rest of its multi-part quote with it: they print as one. */}
            {tool(`Remove quote ${q.reference}`, XIcon, quotes.length === 1, () =>
              go(
                quotes
                  .filter((o) => (q.set === null ? o !== q : o.set?.id !== q.set.id))
                  .map((o) => o.quoteNo),
              ),
            )}
          </span>
        ))}
      </div>
      {customerCode !== null && nos.length < MAX_PRINT_QUOTES && (
        <AddQuote customerCode={customerCode} exclude={nos} onAdd={(n) => go([...nos, n])} />
      )}
    </div>
  );
}

function AddQuote({
  customerCode,
  exclude,
  onAdd,
}: {
  readonly customerCode: string;
  readonly exclude: ReadonlyArray<number>;
  readonly onAdd: (quoteNo: number) => void;
}) {
  const result = useAtomValue(customerQuotesQuery(customerCode));
  if (!AsyncResult.isSuccess(result)) return null;
  // As in rl-erp's builder: open quotes of this customer that are cleared for the customer.
  const options = result.value
    .filter((q) => !exclude.includes(q.quoteNo) && q.status !== "lost" && printableAlone(q))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  if (options.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        This customer has no other quotes that can go on the document (approved, checked, not lost).
      </p>
    );
  }
  return (
    <Choice
      value=""
      onChange={(v) => v && onAdd(Number(v))}
      options={options.map((q) => [
        String(q.quoteNo),
        <>
          {q.reference} · {q.title || q.description || "Untitled"} ({q.status})
        </>,
      ])}
      placeholder={`Add another quote for this customer (${options.length} more)…`}
      className="w-full sm:w-96"
      aria-label="Add another quote"
    />
  );
}
