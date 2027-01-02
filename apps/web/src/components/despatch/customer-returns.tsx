import { useAtomSet } from "@effect/atom-react";
import {
  CUSTOMER_RETURN_DISPOSITION_LABELS,
  CUSTOMER_RETURN_REASON_LABELS,
  type CustomerReturn,
  returnToCredit,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { Fragment, type ReactNode } from "react";
import { StatusBadge as Badge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import {
  CustomerLink,
  CustomerReturnLink,
  DespatchLink,
  InvoiceLink,
  OrderLink,
  PartLink,
} from "@/components/links";
import { OneLine } from "@/components/one-line";
import { cancelledText } from "@/components/purchasing/supplier-returns";
import { StatusBadge, statusText } from "@/components/status-badge";
import { cents } from "@/lib/csv";
import { describeExit } from "@/lib/errors";
import { date, dateTime, money, qty } from "@/lib/format";
import { customerReturnsKey, setCustomerReturnNoCreditAtom } from "@/rpc/customer-returns";
import { despatchKey } from "@/rpc/despatch";
import { invoicesKey } from "@/rpc/invoices";

/** How a return left the goods, line by line: "Back to stock", "Scrapped" or both. */
export const returnHandling = (r: CustomerReturn) =>
  [...new Set(r.lines.map((l) => l.disposition))]
    .map((d) => CUSTOMER_RETURN_DISPOSITION_LABELS[d])
    .join(", ");

/** Saves why a return needs no credit; null puts it back on the list. */
export function useSaveNoCredit(ret: CustomerReturn) {
  const save = useAtomSet(setCustomerReturnNoCreditAtom, { mode: "promiseExit" });
  return async (reason: string | null): Promise<string | null> => {
    const exit = await save({
      payload: { returnNo: ret.returnNo, reason },
      reactivityKeys: [customerReturnsKey, despatchKey, invoicesKey],
    });
    return Exit.isSuccess(exit) ? null : (describeExit(exit) ?? "Could not save it");
  };
}

/** The credit note a return has, with its status, why it needs none, or that it waits for one. */
export function ReturnCredit({ ret }: { readonly ret: CustomerReturn }) {
  if (ret.noCredit)
    return (
      <span>
        Not needed: {ret.noCredit.reason}
        <span className="text-muted-foreground">
          {" "}
          ({ret.noCredit.by && `${ret.noCredit.by}, `}
          {dateTime(ret.noCredit.at)})
        </span>
      </span>
    );
  if (returnToCredit(ret) && ret.creditNoteNo === null)
    return <Badge tone="warning">To credit</Badge>;
  if (ret.creditNoteNo === null) return <span className="text-muted-foreground">None</span>;
  return (
    <span className="inline-flex items-center gap-1">
      <InvoiceLink invoiceNo={ret.creditNoteNo} />
      {ret.creditNoteStatus && <StatusBadge kind="invoice" status={ret.creditNoteStatus} />}
    </span>
  );
}

/** Several links on one line, cut short when there are more than fit; `title` has them all. */
function Listed({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <span data-whole="" className="block max-w-44 truncate" title={title}>
      {children}
    </span>
  );
}

/** Returns as a table: on a BOL, an order or a credit note, or all of them. */
export function CustomerReturnList({
  returns,
  showDespatch = false,
  showCustomer = false,
  showCosts,
  empty,
  exportAs,
}: {
  readonly returns: ReadonlyArray<CustomerReturn>;
  readonly showDespatch?: boolean;
  readonly showCustomer?: boolean;
  readonly showCosts: boolean;
  readonly empty: string;
  /** Export CSV above the table, under this file name (`DataTable`). */
  readonly exportAs?: string | undefined;
}) {
  const columns: ReadonlyArray<Column<CustomerReturn>> = [
    {
      header: "Return",
      sort: (r) => r.returnNo,
      cell: (r) => <CustomerReturnLink returnNo={r.returnNo} />,
    },
    { header: "Returned on", sort: (r) => r.returnedOn, cell: (r) => date(r.returnedOn) },
    ...(showCustomer
      ? ([
          {
            header: "Code",
            priority: 3,
            sort: (r) => r.customerCode,
            cell: (r) => <CustomerLink code={r.customerCode} />,
          },
          {
            header: "Customer",
            className: "w-1/5",
            sort: (r) => r.customerName,
            cell: (r) => (
              <OneLine fill className="min-w-32">
                {r.customerName}
              </OneLine>
            ),
          },
        ] satisfies ReadonlyArray<Column<CustomerReturn>>)
      : []),
    ...(showDespatch
      ? ([
          {
            header: "BOL",
            priority: "phone",
            sort: (r) => r.despatchNo,
            cell: (r) => <DespatchLink despatchNo={r.despatchNo} />,
          },
        ] satisfies ReadonlyArray<Column<CustomerReturn>>)
      : []),
    {
      header: "Items",
      sort: (r) => r.lines[0]?.partNo,
      csv: (r) => r.lines.map((l) => l.partNo).join(", "),
      cell: (r) => (
        <Listed title={r.lines.map((l) => l.partNo).join(", ")}>
          {r.lines.map((l, i) => (
            <Fragment key={l.id}>
              {i > 0 && ", "}
              <PartLink partId={l.partId}>{l.partNo}</PartLink>
            </Fragment>
          ))}
        </Listed>
      ),
    },
    {
      header: "Order / line",
      priority: 2,
      sort: (r) => r.lines[0]?.orderNo,
      csv: (r) => r.lines.map((l) => `${l.orderNo}/${l.lineNo}`).join(", "),
      cell: (r) => (
        <Listed title={r.lines.map((l) => `${l.orderNo}/${l.lineNo}`).join(", ")}>
          {r.lines.map((l, i) => (
            <Fragment key={l.id}>
              {i > 0 && ", "}
              <OrderLink orderNo={l.orderNo}>
                {l.orderNo}/{l.lineNo}
              </OrderLink>
            </Fragment>
          ))}
        </Listed>
      ),
    },
    {
      header: "Quantity",
      sort: (r) => r.totalQuantity,
      cell: (r) => qty(r.totalQuantity),
      numeric: true,
    },
    {
      header: "Goods",
      sort: returnHandling,
      csv: (r) => (r.cancelledAt === null ? returnHandling(r) : "Return cancelled"),
      cell: (r) =>
        r.cancelledAt === null ? (
          returnHandling(r)
        ) : (
          <span title={cancelledText(r) ?? undefined}>Return cancelled</span>
        ),
    },
    ...(showCosts
      ? ([
          {
            header: "Scrapped value",
            priority: 2,
            sort: (r) => r.scrappedValue,
            csv: (r) => cents(r.scrappedValue),
            cell: (r) => (r.scrappedValue ? money(r.scrappedValue) : "—"),
            numeric: true,
          },
        ] satisfies ReadonlyArray<Column<CustomerReturn>>)
      : []),
    {
      header: "Reason",
      priority: 1,
      sort: (r) => CUSTOMER_RETURN_REASON_LABELS[r.reason],
      cell: (r) => CUSTOMER_RETURN_REASON_LABELS[r.reason],
    },
    {
      header: "Ships again",
      priority: 3,
      sort: (r) => (r.reopenLines ? "Yes" : "No"),
      cell: (r) => (r.reopenLines ? "Yes" : "No"),
    },
    {
      header: "Credit note",
      sort: (r) => r.creditNoteNo,
      cell: (r) =>
        r.creditNoteNo === null ? (
          <span className="text-muted-foreground">
            {returnToCredit(r) ? "To credit" : "Not needed"}
          </span>
        ) : (
          <InvoiceLink invoiceNo={r.creditNoteNo} />
        ),
    },
    {
      header: "Credit status",
      sort: (r) => r.creditNoteStatus,
      csv: (r) => r.creditNoteStatus && statusText(r.creditNoteStatus, "invoice"),
      cell: (r) =>
        r.creditNoteStatus ? <StatusBadge kind="invoice" status={r.creditNoteStatus} /> : "—",
    },
  ];
  return (
    <DataTable
      rows={returns}
      exportAs={exportAs}
      columns={columns}
      rowKey={(r) => r.returnNo}
      empty={empty}
    />
  );
}
