import { useAtomValue } from "@effect/atom-react";
import type { BilledNotShipped } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FileMinusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Anchor } from "@/components/app/anchor";
import { Panel } from "@/components/app/page";
import { InvoiceLink, OrderLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatMoneyIn, formatNumber } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { queryIf } from "@/rpc/allowed";
import { billedNotShippedAtom, invoiceAtom } from "@/rpc/invoices";
import { InvoiceStatusBadge } from "./invoice-meta";

const CreditNoteDialog = openedLater(() =>
  import("./credit-note-dialog").then((m) => m.CreditNoteDialog),
);

/** The reason a credit for it starts with: what the customer reads on the credit note. */
const reasonFor = (row: BilledNotShipped) =>
  row.kind === "deposit"
    ? `Deposit left on order ${row.orderNo}`
    : `${formatNumber(row.quantity ?? 0)} billed ahead on order ${row.orderNo} and not shipped`;

/**
 * Goods billed ahead and then shipped short, or a deposit left when its order closed: the
 * customer is billed for something that will not ship, so each opens the credit note for it.
 * One not issued yet is issued first. Nothing shows when there are none.
 */
export function BilledNotShippedPanel({ orderNo }: { readonly orderNo?: number }) {
  const { can, canCall } = useAccess();
  const navigate = useNavigate();
  const result = useAtomValue(queryIf(canCall("listBilledNotShipped"), () => billedNotShippedAtom));
  const [crediting, setCrediting] = useState<BilledNotShipped | null>(null);
  const all = AsyncResult.isSuccess(result) ? (result.value ?? []) : [];
  const rows = orderNo === undefined ? all : all.filter((row) => row.orderNo === orderNo);
  if (rows.length === 0 && crediting === null) return null;
  const mayCredit = canCall("createCreditNote");
  return (
    <Anchor id="billed-not-shipped">
      <Panel
        title="Billed, not shipped"
        description="Billed ahead on lines and orders that have closed since: credit the customer the difference"
      >
        <ul className="divide-border/70 -my-2 divide-y" data-testid="billed-not-shipped">
          {rows.map((row) => (
            <li
              key={row.invoiceLineId}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5 text-sm"
            >
              <div className="min-w-0 flex-1 basis-64">
                <div className="truncate font-medium">
                  {row.kind === "deposit"
                    ? `${row.description}: deposit left over`
                    : `${formatNumber(row.quantity ?? 0)} of ${row.description}`}
                </div>
                <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
                  {orderNo === undefined && (
                    <>
                      <span>{row.customerName}</span>
                      <OrderLink orderNo={row.orderNo}>
                        Order {row.orderNo}
                        {row.lineNo === null ? "" : `/${row.lineNo}`}
                      </OrderLink>
                    </>
                  )}
                  {orderNo !== undefined && row.lineNo !== null && <span>Line {row.lineNo}</span>}
                  <InvoiceLink invoiceNo={row.invoiceNo}>Invoice {row.invoiceNo}</InvoiceLink>
                  <InvoiceStatusBadge status={row.invoiceStatus} />
                </div>
              </div>
              {can("prices.view") && (
                <span className="font-medium tabular">{formatMoneyIn(row.goodsValue, row)}</span>
              )}
              {row.invoiceStatus === "pending" ? (
                <span className="text-muted-foreground max-w-48 text-xs">
                  Not issued yet: issue it, then credit it
                </span>
              ) : (
                mayCredit && (
                  <Button size="sm" variant="outline" onClick={() => setCrediting(row)}>
                    <FileMinusIcon />
                    Credit the difference
                  </Button>
                )
              )}
            </li>
          ))}
        </ul>
        {crediting && (
          <CreditBilled
            row={crediting}
            onClose={() => setCrediting(null)}
            onCreated={(no) => {
              setCrediting(null);
              void navigate({ to: "/invoices/$invoiceNo", params: { invoiceNo: String(no) } });
            }}
          />
        )}
      </Panel>
    </Anchor>
  );
}

/** The credit note for one of them, filled in once its invoice has loaded. */
function CreditBilled({
  row,
  onClose,
  onCreated,
}: {
  readonly row: BilledNotShipped;
  readonly onClose: () => void;
  readonly onCreated: (creditNoteNo: number) => void;
}) {
  const result = useAtomValue(invoiceAtom(row.invoiceNo));
  const failed = AsyncResult.isFailure(result);
  useEffect(() => {
    if (!failed) return;
    toast.error(`Couldn't load invoice ${row.invoiceNo}. Try again in a moment.`);
    onClose();
  }, [failed]);
  if (!AsyncResult.isSuccess(result)) return null;
  return (
    <CreditNoteDialog
      invoice={result.value}
      start={{
        invoiceLineId: row.invoiceLineId,
        // What is left of a deposit is credited as the whole of its one line.
        quantity: row.quantity ?? 1,
        narrative: reasonFor(row),
      }}
      open
      onOpenChange={(open) => !open && onClose()}
      onCreated={onCreated}
    />
  );
}
