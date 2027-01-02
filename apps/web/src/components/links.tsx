import { tripLabel } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { Link, type LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { type OrderRefParts, orderNumber } from "@/lib/order-ref";
import { prefetchOn } from "@/lib/prefetch-routes";

/**
 * Links to one record's page, so every list can jump to the record a row names. Each takes
 * the record's key and renders it (or `children`) as the link text.
 */

const linkClass = "font-mono text-primary underline-offset-4 hover:underline";

type Key = string | number;

type Page = NonNullable<LinkProps["to"]>;
type ParamsOf<To extends string> = To extends `${string}/$${infer Name}`
  ? Readonly<Record<Name, string>>
  : never;

/** Called, not drawn as a part of its own: a list has one in most of its cells. */
const recordLink = <To extends Page>(
  to: To,
  params: ParamsOf<To>,
  text: ReactNode,
  more?: Partial<ReturnType<typeof prefetchOn>> & Pick<LinkProps, "search">,
) => (
  <Link {...({ to, params } as LinkProps)} className={linkClass} {...more}>
    {text}
  </Link>
);

/** `recordLink` to a page whose data is fetched once the link is pointed at. */
const fetched = <To extends Page>(to: To, params: ParamsOf<To>, text: ReactNode) =>
  recordLink(to, params, text, prefetchOn(to, params));

/** A customer's page: their code, or `children`, their name, which a table may cut short. */
export const CustomerLink = ({ code, children }: { code: string; children?: ReactNode }) =>
  fetched("/customers/$code", { code }, nameOr(code, children));

/** A supplier's page, as `CustomerLink` does a customer's. */
export const SupplierLink = ({ code, children }: { code: string; children?: ReactNode }) =>
  fetched("/suppliers/$code", { code }, nameOr(code, children));

const nameOr = (code: string, name: ReactNode) =>
  name === undefined ? code : <span className="font-sans">{name}</span>;

export function SpecLink({
  specNo,
  versionNo,
  children,
}: {
  specNo: Key;
  versionNo?: Key | null;
  children?: ReactNode;
}) {
  const spec = String(specNo);
  const v = versionNo == null ? null : Number(versionNo);
  return recordLink("/specs/$specNo", { specNo: spec }, children ?? itemNumber(spec, v), {
    search: v === null ? {} : { v },
    ...prefetchOn("/specs/$specNo", { specNo: spec, v: versionNo?.toString() }),
  });
}

/** A quote by its number, shown as its reference (CPP0001) when given. */
export const QuoteLink = ({ quoteNo, children }: { quoteNo: Key; children?: ReactNode }) =>
  fetched("/quotes/$quoteNo", { quoteNo: String(quoteNo) }, children ?? quoteNo);

export const OrderLink = ({ orderNo, children }: { orderNo: Key; children?: ReactNode }) =>
  fetched("/orders/$orderNo", { orderNo: String(orderNo) }, children ?? orderNo);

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

export const JobLink = ({ woNo, children }: { woNo: Key; children?: ReactNode }) =>
  fetched("/production/$woNo", { woNo: String(woNo) }, children ?? woNo);

export const PurchaseOrderLink = ({ poNo, children }: { poNo: Key; children?: ReactNode }) =>
  fetched("/purchasing/$poNo", { poNo: String(poNo) }, children ?? poNo);

export const GoodsReceiptLink = ({ grnNo }: { grnNo: Key }) =>
  recordLink("/goods-in/$grnNo", { grnNo: String(grnNo) }, grnNo);

export const PartLink = ({ partId, children }: { partId: Key; children: ReactNode }) =>
  fetched("/stock/$partId", { partId: String(partId) }, children);

export const DespatchLink = ({ despatchNo, children }: { despatchNo: Key; children?: ReactNode }) =>
  recordLink("/despatches/$despatchNo", { despatchNo: String(despatchNo) }, children ?? despatchNo);

export const CustomerReturnLink = ({
  returnNo,
  children,
}: {
  returnNo: Key;
  children?: ReactNode;
}) => recordLink("/returns/$returnNo", { returnNo: String(returnNo) }, children ?? returnNo);

export const ComplaintLink = ({ complaintNo }: { complaintNo: Key }) =>
  recordLink("/complaints/$complaintNo", { complaintNo: String(complaintNo) }, complaintNo);

export const InvoiceLink = ({ invoiceNo, children }: { invoiceNo: Key; children?: ReactNode }) =>
  fetched("/invoices/$invoiceNo", { invoiceNo: String(invoiceNo) }, children ?? invoiceNo);

export const StyleLink = ({ styleId, children }: { styleId: Key; children: ReactNode }) =>
  recordLink("/setup/styles/$styleId", { styleId: String(styleId) }, children);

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
