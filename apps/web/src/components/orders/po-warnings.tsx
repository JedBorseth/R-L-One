import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CalendarOffIcon, TriangleAlertIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { OrderLink } from "@/components/links";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { formatDate, todayIso } from "@/lib/format";
import { useProposedDueDate } from "@/lib/proposed-due-date";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { ordersWithPoQuery } from "@/rpc/orders";

/** A line of warning beside an order's fields. It never stops anything being saved. */
export function PoWarning({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <p role="alert" className={cn("text-warning-ink flex gap-1.5 text-xs", className)}>
      <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/**
 * Says so when an order is dated after today: mostly the customer's due date typed in the wrong
 * box, which prices the order as of that day. Only a warning.
 */
export function FutureOrderDateWarning({
  orderDate,
  dueField,
}: {
  readonly orderDate: string;
  /** Where the due date goes on this screen. */
  readonly dueField: string;
}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(orderDate) || orderDate <= todayIso()) return null;
  return (
    <PoWarning>
      The order date {formatDate(orderDate)} is in the future. It is the day the customer placed the
      order, and prices are as of it. The day they want it goes in {dueField}.
    </PoWarning>
  );
}

/** Says so when the day goods are due has already gone: a year or month typed wrong. */
export function PastDueWarning({
  dueOn,
  what = "The due date",
  className,
}: {
  readonly dueOn: string;
  readonly what?: string;
  readonly className?: string;
}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn) || dueOn >= todayIso()) return null;
  return (
    <PoWarning {...(className === undefined ? {} : { className })}>
      {what} {formatDate(dueOn)} has already passed. Check the year and the month.
    </PoWarning>
  );
}

/**
 * Says so when the plant is shut on the day goods are due: a weekend, a holiday or a closure in
 * the production calendar. Only a hint: a customer may want that day, and it is saved as typed.
 */
export function ClosedDayHint({
  dueOn,
  what,
  className,
}: {
  readonly dueOn: string;
  /** Named where several dates share the screen: "Line 2's due date". */
  readonly what?: string;
  readonly className?: string;
}) {
  const day = useSettled(dueOn);
  if (day !== dueOn || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < todayIso()) return null;
  return (
    <ClosedDay
      day={day}
      {...(what === undefined ? {} : { what })}
      {...(className === undefined ? {} : { className })}
    />
  );
}

function ClosedDay({
  day,
  what,
  className,
}: {
  readonly day: string;
  readonly what?: string;
  readonly className?: string;
}) {
  // No days on from a day the plant is open is that day.
  const opens = useProposedDueDate(day, 0);
  if (opens === null || opens === day) return null;
  return (
    <p
      role="note"
      aria-label="Closed day"
      className={cn("text-muted-foreground flex gap-1.5 text-xs", className)}
    >
      <CalendarOffIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>
        {what ? `${what}, ${formatDate(day)}: the` : "The"} plant is closed that day. It opens next
        on {formatDate(opens)}.
      </span>
    </p>
  );
}

/**
 * Says so when the customer already has an order with this PO, with a link to it. Only a
 * warning: one PO is sometimes entered as two orders on purpose.
 */
export function DuplicatePoWarning({
  customerCode,
  customerPo,
  exceptOrderNo,
  className,
}: {
  readonly customerCode: string;
  readonly customerPo: string;
  /** The order being edited, which is not its own duplicate. */
  readonly exceptOrderNo?: number;
  readonly className?: string;
}) {
  const allowed = useAccess().canCall("listOrdersWithPo");
  const po = useSettled(customerPo.trim());
  const result = useAtomValue(
    queryIf(allowed && po !== "" && customerCode !== "", () =>
      ordersWithPoQuery({
        customerCode: customerCode as CustomerCode,
        customerPo: po,
        ...(exceptOrderNo === undefined ? {} : { exceptOrderNo }),
      }),
    ),
  );
  const orders = AsyncResult.isSuccess(result) ? (result.value ?? []) : [];
  // Not while another PO is being typed: the answer is for the last one.
  if (orders.length === 0 || po !== customerPo.trim()) return null;
  return (
    <PoWarning {...(className === undefined ? {} : { className })}>
      PO {po} is already on {orders.length === 1 ? "order" : "orders"}{" "}
      {orders.map((order, i) => (
        <Fragment key={order.orderNo}>
          {i > 0 && ", "}
          <OrderLink orderNo={order.orderNo} /> ({formatDate(order.orderDate)}, {order.status})
        </Fragment>
      ))}
      . Check this one isn't being entered twice.
    </PoWarning>
  );
}

/** Lines about to ship without the PO their customer asks for on every order. */
export function ShippingWithoutPoWarning({
  customer,
  lines,
}: {
  readonly customer: { readonly name: string; readonly poRequired: boolean } | null;
  /** The lines with none, as "order/line". */
  readonly lines: ReadonlyArray<string>;
}) {
  if (!customer?.poRequired || lines.length === 0) return null;
  return (
    <PoWarning>
      {customer.name} asks for a PO number on every order, and {lines.join(", ")}{" "}
      {lines.length === 1 ? "has" : "have"} none. It can ship, but its invoice can't be issued until
      the PO is on it, unless accounts give a reason.
    </PoWarning>
  );
}

/** The customer asks for a PO on every order and there is none yet. */
export function RequiredPoWarning({
  customer,
  customerPo,
  className,
}: {
  readonly customer: { readonly name: string; readonly poRequired: boolean } | null | undefined;
  readonly customerPo: string;
  readonly className?: string;
}) {
  if (!customer?.poRequired || customerPo.trim() !== "") return null;
  return (
    <PoWarning {...(className === undefined ? {} : { className })}>
      {customer.name} asks for a PO number on every order. Without one, its invoice can't be issued
      unless accounts give a reason.
    </PoWarning>
  );
}
