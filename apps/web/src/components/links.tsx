import { tripLabel } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { type OrderRefParts, orderNumber } from "@/lib/order-ref";
import { prefetchOn } from "@/lib/prefetch-routes";

/**
 * Links to one record's page, so every list can jump to the record a row names. Each takes
 * the record's key and renders it (or `children`) as the link text.
 */

const linkClass = "font-mono text-primary underline-offset-4 hover:underline";

type Key = string | number;

/** A customer's page: their code, or `children`, their name, which a table may cut short. */
export function CustomerLink({ code, children }: { code: string; children?: ReactNode }) {
  return (
    <Link
      to="/customers/$code"
      params={{ code }}
      className={linkClass}
      {...prefetchOn("/customers/$code", { code })}
    >
      {children === undefined ? code : <span className="font-sans">{children}</span>}
    </Link>
  );
}

/** A supplier's page, as `CustomerLink` does a customer's. */
export function SupplierLink({ code, children }: { code: string; children?: ReactNode }) {
  return (
    <Link
      to="/suppliers/$code"
      params={{ code }}
      className={linkClass}
      {...prefetchOn("/suppliers/$code", { code })}
    >
      {children === undefined ? code : <span className="font-sans">{children}</span>}
    </Link>
  );
}

export function SpecLink({
  specNo,
  versionNo,
  children,
}: {
  specNo: Key;
  versionNo?: Key | null;
  children?: ReactNode;
}) {
  return (
    <Link
      to="/specs/$specNo"
      params={{ specNo: String(specNo) }}
      search={versionNo == null ? {} : { v: Number(versionNo) }}
      className={linkClass}
      {...prefetchOn("/specs/$specNo", { specNo: String(specNo), v: versionNo?.toString() })}
    >
      {children ?? itemNumber(String(specNo), versionNo == null ? null : Number(versionNo))}
    </Link>
  );
}

/** A quote by its number, shown as its reference (CPP0001) when given. */
export function QuoteLink({ quoteNo, children }: { quoteNo: Key; children?: ReactNode }) {
  return (
    <Link
      to="/quotes/$quoteNo"
      params={{ quoteNo: String(quoteNo) }}
      className={linkClass}
      {...prefetchOn("/quotes/$quoteNo", { quoteNo: String(quoteNo) })}
    >
      {children ?? quoteNo}
    </Link>
  );
}

export function OrderLink({ orderNo, children }: { orderNo: Key; children?: ReactNode }) {
  return (
    <Link
      to="/orders/$orderNo"
      params={{ orderNo: String(orderNo) }}
      className={linkClass}
      {...prefetchOn("/orders/$orderNo", { orderNo: String(orderNo) })}
    >
      {children ?? orderNo}
    </Link>
  );
}

/**
 * An order or order line by the customer's PO, with RL Packaging's own number small beside it;
 * without a PO, by that number alone. `link` opens the order.
 */
export function OrderRef({ link = false, ...order }: OrderRefParts & { link?: boolean }) {
  const number = orderNumber(order);
  const content = order.customerPo ? (
    // Cut short in a table, the PO gives way and our number stays (`styles.css`).
    <span data-ref="">
      <span>PO {order.customerPo}</span>{" "}
      <span className="text-muted-foreground font-mono text-[11px] font-normal">{number}</span>
    </span>
  ) : (
    <span className="font-mono text-[0.93em]">{number}</span>
  );
  return link ? <OrderLink orderNo={order.orderNo}>{content}</OrderLink> : <span>{content}</span>;
}

export function JobLink({ woNo, children }: { woNo: Key; children?: ReactNode }) {
  return (
    <Link
      to="/production/$woNo"
      params={{ woNo: String(woNo) }}
      className={linkClass}
      {...prefetchOn("/production/$woNo", { woNo: String(woNo) })}
    >
      {children ?? woNo}
    </Link>
  );
}

export function PurchaseOrderLink({ poNo, children }: { poNo: Key; children?: ReactNode }) {
  return (
    <Link
      to="/purchasing/$poNo"
      params={{ poNo: String(poNo) }}
      className={linkClass}
      {...prefetchOn("/purchasing/$poNo", { poNo: String(poNo) })}
    >
      {children ?? poNo}
    </Link>
  );
}

export function GoodsReceiptLink({ grnNo, children }: { grnNo: Key; children?: ReactNode }) {
  return (
    <Link to="/goods-in/$grnNo" params={{ grnNo: String(grnNo) }} className={linkClass}>
      {children ?? grnNo}
    </Link>
  );
}

export function PartLink({ partId, children }: { partId: Key; children: ReactNode }) {
  return (
    <Link
      to="/stock/$partId"
      params={{ partId: String(partId) }}
      className={linkClass}
      {...prefetchOn("/stock/$partId", { partId: String(partId) })}
    >
      {children}
    </Link>
  );
}

export function DespatchLink({ despatchNo, children }: { despatchNo: Key; children?: ReactNode }) {
  return (
    <Link
      to="/despatches/$despatchNo"
      params={{ despatchNo: String(despatchNo) }}
      className={linkClass}
    >
      {children ?? despatchNo}
    </Link>
  );
}

export function CustomerReturnLink({
  returnNo,
  children,
}: {
  returnNo: Key;
  children?: ReactNode;
}) {
  return (
    <Link to="/returns/$returnNo" params={{ returnNo: String(returnNo) }} className={linkClass}>
      {children ?? returnNo}
    </Link>
  );
}

export function ComplaintLink({ complaintNo }: { complaintNo: Key }) {
  return (
    <Link
      to="/complaints/$complaintNo"
      params={{ complaintNo: String(complaintNo) }}
      className={linkClass}
    >
      {complaintNo}
    </Link>
  );
}

export function InvoiceLink({ invoiceNo, children }: { invoiceNo: Key; children?: ReactNode }) {
  return (
    <Link
      to="/invoices/$invoiceNo"
      params={{ invoiceNo: String(invoiceNo) }}
      className={linkClass}
      {...prefetchOn("/invoices/$invoiceNo", { invoiceNo: String(invoiceNo) })}
    >
      {children ?? invoiceNo}
    </Link>
  );
}

export function StyleLink({ styleId, children }: { styleId: Key; children: ReactNode }) {
  return (
    <Link to="/setup/styles/$styleId" params={{ styleId: String(styleId) }} className={linkClass}>
      {children}
    </Link>
  );
}

/**
 * An item by its spec, at the version given, when the part has one; else the part's stock
 * page. Record numbers for items go to the item page, never the stock page.
 */
export function ItemLink({
  specNo,
  versionNo,
  partId,
  children,
}: {
  specNo: Key | null;
  versionNo?: Key | null;
  partId?: Key | null;
  children: ReactNode;
}) {
  if (specNo !== null) {
    return (
      <SpecLink specNo={specNo} versionNo={versionNo ?? null}>
        {children}
      </SpecLink>
    );
  }
  if (partId != null) return <PartLink partId={partId}>{children}</PartLink>;
  return <span className="font-mono">{children}</span>;
}

/**
 * A delivery trip (RT-104): its day on the trips board, with the trip picked out. Trips have
 * no page of their own; the day board is where one is planned and sent.
 */
export function TripLink({
  tripNo,
  tripDate,
  children,
}: {
  tripNo: number;
  tripDate: string | null;
  children?: ReactNode;
}) {
  return (
    <Link
      to="/trips"
      search={{ ...(tripDate ? { date: tripDate } : {}), trip: tripNo }}
      className={linkClass}
    >
      {children ?? tripLabel(tripNo)}
    </Link>
  );
}

/** A cutting die or print plate by its reference: the tooling list searched for it. */
export function ToolingLink({
  kind,
  toolRef,
  children,
}: {
  kind: "die" | "plate";
  toolRef: string;
  children?: ReactNode;
}) {
  return (
    <Link
      to={kind === "die" ? "/tooling/dies" : "/tooling/plates"}
      search={{ q: toolRef }}
      className={linkClass}
    >
      {children ?? toolRef}
    </Link>
  );
}
