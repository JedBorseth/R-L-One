import { tripLabel } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useAccess } from "@/lib/access";
import { type OrderRefParts, orderNumber } from "@/lib/order-ref";
import { prefetchOn } from "@/lib/prefetch-routes";

/**
 * Links to one record's page, so every list can jump to the record a row names. Each takes
 * the record's key and renders it (or `children`) as the link text. For somebody who may not open
 * that page it is the same text, not a link.
 */

const linkClass = "font-mono text-primary underline-offset-4 hover:underline";

type Key = string | number;

/**
 * `children`, a link or a button with one in it, for somebody who may open the screen it leads to
 * (its route, as `to` has it). For anybody else `otherwise`: what the link says, where that is worth
 * reading by itself (a customer's name, "3 supplier invoices"), and nothing where it is not ("See
 * supplier invoices").
 */
export function WhenOpen({
  to,
  otherwise = null,
  children,
}: {
  readonly to: string;
  readonly otherwise?: ReactNode;
  readonly children: ReactNode;
}) {
  return useAccess().opens(to) ? children : otherwise;
}

/** A record link's text, when it can't be one. */
const plain = (text: ReactNode) => <span className="font-mono">{text}</span>;

/** A customer's page: their code, or `children`, their name, which a table may cut short. */
export function CustomerLink({ code, children }: { code: string; children?: ReactNode }) {
  const text = children === undefined ? code : <span className="font-sans">{children}</span>;
  return (
    <WhenOpen to="/customers/$code" otherwise={plain(text)}>
      <Link
        to="/customers/$code"
        params={{ code }}
        className={linkClass}
        {...prefetchOn("/customers/$code", { code })}
      >
        {text}
      </Link>
    </WhenOpen>
  );
}

/** A supplier's page, as `CustomerLink` does a customer's. */
export function SupplierLink({ code, children }: { code: string; children?: ReactNode }) {
  const text = children === undefined ? code : <span className="font-sans">{children}</span>;
  return (
    <WhenOpen to="/suppliers/$code" otherwise={plain(text)}>
      <Link
        to="/suppliers/$code"
        params={{ code }}
        className={linkClass}
        {...prefetchOn("/suppliers/$code", { code })}
      >
        {text}
      </Link>
    </WhenOpen>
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
  const text = children ?? itemNumber(String(specNo), versionNo == null ? null : Number(versionNo));
  return (
    <WhenOpen to="/specs/$specNo" otherwise={plain(text)}>
      <Link
        to="/specs/$specNo"
        params={{ specNo: String(specNo) }}
        search={versionNo == null ? {} : { v: Number(versionNo) }}
        className={linkClass}
      >
        {text}
      </Link>
    </WhenOpen>
  );
}

/** A quote by its number, shown as its reference (CPP0001) when given. */
export function QuoteLink({ quoteNo, children }: { quoteNo: Key; children?: ReactNode }) {
  const text = children ?? quoteNo;
  return (
    <WhenOpen to="/quotes/$quoteNo" otherwise={plain(text)}>
      <Link
        to="/quotes/$quoteNo"
        params={{ quoteNo: String(quoteNo) }}
        className={linkClass}
        {...prefetchOn("/quotes/$quoteNo", { quoteNo: String(quoteNo) })}
      >
        {text}
      </Link>
    </WhenOpen>
  );
}

export function OrderLink({ orderNo, children }: { orderNo: Key; children?: ReactNode }) {
  const text = children ?? orderNo;
  return (
    <WhenOpen to="/orders/$orderNo" otherwise={plain(text)}>
      <Link
        to="/orders/$orderNo"
        params={{ orderNo: String(orderNo) }}
        className={linkClass}
        {...prefetchOn("/orders/$orderNo", { orderNo: String(orderNo) })}
      >
        {text}
      </Link>
    </WhenOpen>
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
  const text = children ?? woNo;
  return (
    <WhenOpen to="/production/$woNo" otherwise={plain(text)}>
      <Link to="/production/$woNo" params={{ woNo: String(woNo) }} className={linkClass}>
        {text}
      </Link>
    </WhenOpen>
  );
}

export function PurchaseOrderLink({ poNo, children }: { poNo: Key; children?: ReactNode }) {
  const text = children ?? poNo;
  return (
    <WhenOpen to="/purchasing/$poNo" otherwise={plain(text)}>
      <Link to="/purchasing/$poNo" params={{ poNo: String(poNo) }} className={linkClass}>
        {text}
      </Link>
    </WhenOpen>
  );
}

export function GoodsReceiptLink({ grnNo, children }: { grnNo: Key; children?: ReactNode }) {
  const text = children ?? grnNo;
  return (
    <WhenOpen to="/goods-in/$grnNo" otherwise={plain(text)}>
      <Link to="/goods-in/$grnNo" params={{ grnNo: String(grnNo) }} className={linkClass}>
        {text}
      </Link>
    </WhenOpen>
  );
}

export function PartLink({ partId, children }: { partId: Key; children: ReactNode }) {
  return (
    <WhenOpen to="/stock/$partId" otherwise={plain(children)}>
      <Link
        to="/stock/$partId"
        params={{ partId: String(partId) }}
        className={linkClass}
        {...prefetchOn("/stock/$partId", { partId: String(partId) })}
      >
        {children}
      </Link>
    </WhenOpen>
  );
}

export function DespatchLink({ despatchNo, children }: { despatchNo: Key; children?: ReactNode }) {
  const text = children ?? despatchNo;
  return (
    <WhenOpen to="/despatches/$despatchNo" otherwise={plain(text)}>
      <Link
        to="/despatches/$despatchNo"
        params={{ despatchNo: String(despatchNo) }}
        className={linkClass}
      >
        {text}
      </Link>
    </WhenOpen>
  );
}

export function CustomerReturnLink({
  returnNo,
  children,
}: {
  returnNo: Key;
  children?: ReactNode;
}) {
  const text = children ?? returnNo;
  return (
    <WhenOpen to="/returns/$returnNo" otherwise={plain(text)}>
      <Link to="/returns/$returnNo" params={{ returnNo: String(returnNo) }} className={linkClass}>
        {text}
      </Link>
    </WhenOpen>
  );
}

export function ComplaintLink({ complaintNo }: { complaintNo: Key }) {
  return (
    <WhenOpen to="/complaints/$complaintNo" otherwise={plain(complaintNo)}>
      <Link
        to="/complaints/$complaintNo"
        params={{ complaintNo: String(complaintNo) }}
        className={linkClass}
      >
        {complaintNo}
      </Link>
    </WhenOpen>
  );
}

export function InvoiceLink({ invoiceNo, children }: { invoiceNo: Key; children?: ReactNode }) {
  const text = children ?? invoiceNo;
  return (
    <WhenOpen to="/invoices/$invoiceNo" otherwise={plain(text)}>
      <Link
        to="/invoices/$invoiceNo"
        params={{ invoiceNo: String(invoiceNo) }}
        className={linkClass}
        {...prefetchOn("/invoices/$invoiceNo", { invoiceNo: String(invoiceNo) })}
      >
        {text}
      </Link>
    </WhenOpen>
  );
}

export function StyleLink({ styleId, children }: { styleId: Key; children: ReactNode }) {
  return (
    <WhenOpen to="/setup/styles/$styleId" otherwise={plain(children)}>
      <Link to="/setup/styles/$styleId" params={{ styleId: String(styleId) }} className={linkClass}>
        {children}
      </Link>
    </WhenOpen>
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
  const text = children ?? tripLabel(tripNo);
  return (
    <WhenOpen to="/trips" otherwise={plain(text)}>
      <Link
        to="/trips"
        search={{ ...(tripDate ? { date: tripDate } : {}), trip: tripNo }}
        className={linkClass}
      >
        {text}
      </Link>
    </WhenOpen>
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
  const text = children ?? toolRef;
  return (
    <WhenOpen to={kind === "die" ? "/tooling/dies" : "/tooling/plates"} otherwise={plain(text)}>
      <Link
        to={kind === "die" ? "/tooling/dies" : "/tooling/plates"}
        search={{ q: toolRef }}
        className={linkClass}
      >
        {text}
      </Link>
    </WhenOpen>
  );
}
