import type {
  Contact,
  CrmTask,
  CustomerActivity,
  CustomerCode,
  DeliveryAddress,
  InvoiceStatus,
  InvoiceSummary,
  InvoiceType,
  SalesOrderSummary,
} from "@rl-one/domain";
import type { RowData } from "@tanstack/react-table";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CircleAlertIcon,
  ClipboardListIcon,
  MailIcon,
  MapPinIcon,
  MessageSquareTextIcon,
  PhoneIcon,
  ReceiptTextIcon,
  ShoppingCartIcon,
  SmartphoneIcon,
  StarIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useMemo } from "react";
import { Code, EmptyMessage, Panel, StatusBadge, type Tone } from "@/components/app/page";
import { TrendChart } from "@/components/charts/charts";
import { CrmTaskActions } from "@/components/crm/crm-task-dialogs";
import { ContactActions } from "@/components/customers/add-contact-dialog";
import { useListed } from "@/components/customers/code-choices";
import {
  DeliveryAddressActions,
  restrictionLabels,
} from "@/components/customers/delivery-address-dialog";
import { Dash, head, RECORD_ROWS, RecordTable, titled } from "@/components/customers/record-table";
import { AddressTaxNote } from "@/components/customers/tax-warning";
import { cellWithNote } from "@/components/data-table/condensed";
import { DataTableSkeleton, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { signedValue } from "@/components/invoices/invoice-meta";
import { OrderLink } from "@/components/links";
import { MapLink } from "@/components/map-link";
import { moneyIn } from "@/components/money-in";
import { fillColumn, OneLine, oneLineRoom } from "@/components/one-line";
import { OrderStatusBadge } from "@/components/orders/order-status";
import { AddressPricesButton } from "@/components/prices/address-prices-dialog";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import {
  formatDate,
  formatDue,
  formatMoneyCompact,
  formatMonth,
  formatMonthYear,
  formatPlace,
  IN_CAD_NOTE,
  inCad,
  monthKey,
  todayIso,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import { outcomeCodesAtom } from "@/rpc/customers";

/** Render one tab's list result: skeleton, failure message, or the rows. */
function TabResult<A>({
  result,
  what,
  columns = 5,
  children,
}: {
  readonly result: AsyncResult.AsyncResult<A, unknown>;
  readonly what: string;
  readonly columns?: number | undefined;
  readonly children: (value: A) => ReactNode;
}) {
  if (AsyncResult.isInitial(result)) {
    return (
      <Panel>
        <DataTableSkeleton rows={4} columns={columns} />
      </Panel>
    );
  }
  if (AsyncResult.isSuccess(result)) return children(result.value);
  return (
    <Panel>
      <EmptyMessage
        icon={CircleAlertIcon}
        title={`Couldn't load ${what}`}
        description={describeCause(result.cause)}
      />
    </Panel>
  );
}

type Table<T extends RowData> = Parameters<typeof useDataTable<T>>[0];

interface ListProps<T extends RowData> {
  readonly title: string;
  readonly describe: (rows: ReadonlyArray<T>) => string;
  readonly action?: ReactNode;
  /** What the rows are, plural. */
  readonly noun: string;
  readonly columns: Table<T>["columns"];
  readonly rowId: (row: T) => number;
  readonly order?: (rows: ReadonlyArray<T>) => ReadonlyArray<T>;
  readonly initialState?: Table<T>["initialState"];
  readonly opens?: Pick<ComponentProps<typeof RecordTable<T>>, "linkColumn" | "getRowLink">;
}

function ListPanel<T extends RowData>({
  rows,
  title,
  describe,
  action,
  noun,
  columns,
  rowId,
  order,
  initialState,
  opens,
}: ListProps<T> & { readonly rows: ReadonlyArray<T> }) {
  const data = useMemo(() => (order ? order(rows) : rows), [rows, order]);
  const table = useDataTable({
    data,
    columns,
    pageSize: RECORD_ROWS,
    getRowId: (row) => String(rowId(row)),
    ...(initialState && { initialState }),
  });
  return (
    <Panel title={title} description={describe(rows)} action={action}>
      <RecordTable table={table} noun={noun} {...opens} />
    </Panel>
  );
}

interface TabProps<T> {
  /** Null for someone who may not see them. */
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<T> | null, unknown>;
  /** The button that adds one. */
  readonly action?: ReactNode;
}

/** A tab listing what an account has of one thing, or what will show there once it has some. */
function ListTab<T extends RowData>({
  result,
  what,
  skeleton,
  empty,
  around = (_rows, panel) => panel,
  ...list
}: {
  readonly what: string;
  /** The columns shown while it loads. */
  readonly skeleton?: number;
  /** What its message says while there are none. */
  readonly empty: Omit<ComponentProps<typeof EmptyMessage>, "action">;
  /** Draws more with the panel. */
  readonly around?: (rows: ReadonlyArray<T>, panel: ReactNode) => ReactNode;
} & TabProps<T> &
  ListProps<T>) {
  return (
    <TabResult result={result} what={what} columns={skeleton}>
      {(rows) =>
        rows === null || rows.length === 0 ? (
          <Panel>
            <EmptyMessage {...empty} action={list.action} />
          </Panel>
        ) : (
          around(rows, <ListPanel {...list} rows={rows} />)
        )
      }
    </TabResult>
  );
}

const muted = (value: string | null) =>
  value ? <span className="text-muted-foreground">{value}</span> : <Dash />;

interface Cell<V, T = unknown> {
  readonly getValue: () => V;
  readonly row: { readonly original: T };
}
const codeCell = (info: Cell<number>) => <Code>{info.getValue()}</Code>;
const poCell = (info: Cell<string>) => <CustomerPo po={info.getValue()} />;
const dateCell = (info: Cell<string | null>) => {
  const day = info.getValue();
  return day ? <span className="tabular">{formatDate(day)}</span> : <Dash />;
};
const totalCell = (info: Cell<number | null, Parameters<typeof moneyIn>[1]>) => (
  <span className="font-medium">{moneyIn(info.getValue(), info.row.original)}</span>
);

const CustomerPo = ({ po }: { readonly po: string }) =>
  po ? <span className={oneLineRoom}>{po}</span> : <Dash />;

const orderColumnHelper = createDataTableColumns<SalesOrderSummary>();
const orderColumns = orderColumnHelper.columns([
  orderColumnHelper.accessor("customerPo", {
    header: head("Customer PO"),
    cell: poCell,
  }),
  orderColumnHelper.accessor("orderNo", {
    header: head("Order"),
    cell: codeCell,
    sortFn: "basic",
  }),
  orderColumnHelper.accessor("orderDate", {
    ...titled("Date", { priority: 2 }),
    cell: dateCell,
  }),
  orderColumnHelper.accessor("status", {
    header: head("Status"),
    cell: (info) => (
      <OrderStatusBadge
        status={info.getValue()}
        undelivered={info.row.original.undelivered}
        closedShort={info.row.original.closedShort}
      />
    ),
  }),
  orderColumnHelper.accessor("lineCount", {
    ...titled("Lines", { align: "right", priority: 3 }),
    sortFn: "basic",
  }),
  orderColumnHelper.accessor("nextDueOn", {
    header: head("Next due"),
    cell: dateCell,
  }),
  orderColumnHelper.accessor("outstandingValue", {
    header: head("Outstanding"),
    cell: (info) => {
      const value = info.getValue();
      return value !== null && value > 0 ? moneyIn(value, info.row.original) : <Dash />;
    },
    meta: { align: "right" },
    sortFn: "basic",
  }),
  orderColumnHelper.accessor("orderValue", {
    ...titled("Value", { align: "right", priority: 1 }),
    cell: totalCell,
    sortFn: "basic",
  }),
]);

/** Order columns hidden from users without `prices.view` (the server sends them null). */
const orderMoneyHidden = { outstandingValue: false, orderValue: false };

/** Order value in C$ per calendar month over the last 12 months (cancelled orders excluded). */
export const orderValueByMonth = (orders: ReadonlyArray<SalesOrderSummary>) => {
  const today = todayIso();
  const months = Array.from({ length: 12 }, (_, i) => monthKey(today, i - 11));
  const totals = new Map(months.map((m) => [m, 0]));
  for (const o of orders) {
    if (o.status === "cancelled") continue;
    const m = o.orderDate.slice(0, 7);
    if (totals.has(m)) totals.set(m, (totals.get(m) ?? 0) + inCad(o.orderValue, o));
  }
  return months.map((m) => ({ key: m, label: formatMonth(m), value: totals.get(m) ?? 0 }));
};

function ValueByMonth({ orders }: { readonly orders: ReadonlyArray<SalesOrderSummary> }) {
  const byMonth = useMemo(() => orderValueByMonth(orders), [orders]);
  const total = byMonth.reduce((sum, m) => sum + m.value, 0);
  const someUsd = orders.some((o) => o.currencyCode !== "CAD");
  const first = byMonth[0];
  const last = byMonth[byMonth.length - 1];
  return (
    <Panel
      title="Order value by month"
      description={
        first && last
          ? `${formatMonthYear(first.key)} – ${formatMonthYear(last.key)} · ${formatMoneyCompact(total)} in total${someUsd ? ` · ${IN_CAD_NOTE}` : ""}`
          : undefined
      }
    >
      <TrendChart
        data={byMonth}
        height={200}
        ariaLabel="Order value by month over the last 12 months"
        format={formatMoneyCompact}
        valueLabel="Ordered"
      />
    </Panel>
  );
}

export function OrdersTab({ result }: TabProps<SalesOrderSummary>) {
  const showMoney = useAccess().can("prices.view");
  return (
    <ListTab
      result={result}
      what="orders"
      skeleton={7}
      empty={{
        icon: ShoppingCartIcon,
        title: "No orders yet",
        description: "Sales orders for this account will show here.",
      }}
      around={(orders, panel) => (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {showMoney && <ValueByMonth orders={orders} />}
          {panel}
        </div>
      )}
      title="Orders"
      describe={(orders) => `${orders.length} on file, newest first`}
      noun="orders"
      columns={orderColumns}
      rowId={(o) => o.orderNo}
      initialState={showMoney ? undefined : { columnVisibility: orderMoneyHidden }}
      opens={{
        linkColumn: "orderNo",
        getRowLink: (o) => ({ to: "/orders/$orderNo", params: { orderNo: String(o.orderNo) } }),
      }}
    />
  );
}

const invoiceTypeLabel: Record<InvoiceType, string> = {
  invoice: "Invoice",
  manual_invoice: "Manual invoice",
  credit_note: "Credit note",
};

const invoiceStatusMeta: Record<InvoiceStatus, { label: string; tone: Tone }> = {
  pending: { label: "To issue", tone: "warning" },
  issued: { label: "Issued", tone: "info" },
  posted: { label: "Posted", tone: "success" },
  void: { label: "Void", tone: "neutral" },
};

const invoiceColumnHelper = createDataTableColumns<InvoiceSummary>();
const invoiceColumns = invoiceColumnHelper.columns([
  invoiceColumnHelper.accessor("invoiceNo", {
    header: head("Number"),
    cell: codeCell,
    sortFn: "basic",
  }),
  invoiceColumnHelper.accessor("invoiceDate", {
    header: head("Date"),
    cell: dateCell,
  }),
  invoiceColumnHelper.accessor("type", {
    ...titled("Type", { priority: 2 }),
    cell: (info) => (
      <span className={cn(info.getValue() === "credit_note" && "text-serious-ink")}>
        {invoiceTypeLabel[info.getValue()]}
      </span>
    ),
  }),
  invoiceColumnHelper.accessor("status", {
    header: head("Status"),
    cell: (info) => {
      const meta = invoiceStatusMeta[info.getValue()];
      return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>;
    },
  }),
  invoiceColumnHelper.accessor("customerPo", {
    ...titled("Customer PO", { priority: 2 }),
    cell: poCell,
  }),
  invoiceColumnHelper.accessor("salesOrderNo", {
    ...titled("Order", { priority: 1 }),
    cell: (info) => {
      const no = info.getValue();
      return no ? <OrderLink orderNo={no} /> : <Dash />;
    },
    sortFn: "basic",
  }),
  invoiceColumnHelper.accessor((row) => signedValue(row, row.goodsTotal), {
    id: "goodsTotal",
    ...titled("Goods", { align: "right", priority: 3 }),
    cell: (info) => (
      <span className="text-muted-foreground">{moneyIn(info.getValue(), info.row.original)}</span>
    ),
    sortFn: "basic",
  }),
  invoiceColumnHelper.accessor((row) => signedValue(row, row.total), {
    id: "total",
    header: head("Total"),
    cell: totalCell,
    meta: { align: "right" },
    sortFn: "basic",
  }),
]);

/** Invoice columns hidden from users without `prices.view` (the server sends them null). */
const invoiceMoneyHidden = { goodsTotal: false, total: false };

export function InvoicesTab({ result }: TabProps<InvoiceSummary>) {
  const showMoney = useAccess().can("prices.view");
  return (
    <ListTab
      result={result}
      what="invoices"
      skeleton={7}
      empty={{
        icon: ReceiptTextIcon,
        title: "No invoices yet",
        description: "Invoices and credit notes appear once goods are shipped.",
      }}
      title="Invoices and credit notes"
      describe={(invoices) => `${invoices.length} on file · credit notes shown negative`}
      noun="invoices"
      columns={invoiceColumns}
      rowId={(i) => i.invoiceNo}
      initialState={showMoney ? undefined : { columnVisibility: invoiceMoneyHidden }}
      opens={{
        linkColumn: "invoiceNo",
        getRowLink: (i) => ({
          to: "/invoices/$invoiceNo",
          params: { invoiceNo: String(i.invoiceNo) },
        }),
      }}
    />
  );
}

const fullName = (c: Contact) =>
  [c.salutation, c.forename, c.surname].filter((p) => p.trim()).join(" ");

const contactColumnHelper = createDataTableColumns<Contact>();
const jobOf = (c: Contact) => [c.jobTitle, c.position].filter(Boolean).join(" · ");

const contactActions = contactColumnHelper.display({
  id: "actions",
  header: () => <span className="sr-only">Actions</span>,
  cell: ({ row }) => <ContactActions contact={row.original} />,
  meta: { align: "right" },
});
const contactColumns = contactColumnHelper.columns([
  contactColumnHelper.accessor((c) => `${c.surname} ${c.forename}`, {
    id: "name",
    header: head("Name"),
    cell: (info) => <span className="font-medium">{fullName(info.row.original)}</span>,
  }),
  contactColumnHelper.accessor(jobOf, {
    id: "job",
    ...titled("Job", { priority: 1 }),
    cell: (info) => muted(info.getValue()),
  }),
  contactColumnHelper.accessor("phone", {
    header: "Phone",
    cell: (info) => {
      const fax = info.row.original.fax;
      return (
        <div className={cellWithNote}>
          {contactLink(info.getValue(), "tel", PhoneIcon)}
          {fax && <span className="text-muted-foreground text-xs tabular">Fax {fax}</span>}
        </div>
      );
    },
  }),
  contactColumnHelper.accessor("mobile", {
    header: "Mobile",
    cell: (info) => contactLink(info.getValue(), "tel", SmartphoneIcon),
  }),
  contactColumnHelper.accessor("email", {
    header: "Email",
    cell: (info) => contactLink(info.getValue(), "mailto", MailIcon),
  }),
  contactColumnHelper.accessor("notes", {
    header: "Notes",
    cell: (info) => {
      const c = info.row.original;
      return (
        <div className="flex items-center gap-2">
          <ContactGets contact={c} />
          <span className="text-muted-foreground block max-w-[28rem] truncate" title={c.notes}>
            {c.notes}
          </span>
        </div>
      );
    },
  }),
  contactActions,
]);

/** What the contact is sent. */
const ContactGets = ({ contact: c }: { readonly contact: Contact }) =>
  [
    c.getsInvoices && "Invoices",
    c.getsAcknowledgements && "Acknowledgements",
    c.getsPickupNotices && "Pickups",
    c.getsPriceLetters && "Price letters",
    c.excludeFromMailshots && "No mailshots",
  ].map(
    (what) =>
      what && (
        <StatusBadge key={what} tone="neutral">
          {what}
        </StatusBadge>
      ),
  );

/**
 * On a phone, each person's numbers and email one under the other: side by side they are
 * squeezed to a few letters a line.
 */
const phoneContactColumns = contactColumnHelper.columns([
  contactColumnHelper.accessor((c) => `${c.surname} ${c.forename}`, {
    id: "name",
    header: head("Contact"),
    cell: (info) => {
      const c = info.row.original;
      const job = jobOf(c);
      return (
        <div className="grid min-w-0 gap-1.5 py-1.5 whitespace-normal">
          <div>
            <span className="font-medium">{fullName(c)}</span>
            {job && <span className="text-muted-foreground block text-xs">{job}</span>}
          </div>
          {c.phone && contactLink(c.phone, "tel", PhoneIcon)}
          {c.mobile && contactLink(c.mobile, "tel", SmartphoneIcon)}
          {c.email && contactLink(c.email, "mailto", MailIcon)}
          {c.fax && <span className="text-muted-foreground text-xs tabular">Fax {c.fax}</span>}
          <div className="flex flex-wrap gap-1 empty:hidden">
            <ContactGets contact={c} />
          </div>
          {c.notes && <span className="text-muted-foreground text-xs">{c.notes}</span>}
        </div>
      );
    },
    meta: { cellClassName: "w-full" },
  }),
  contactActions,
]);

function contactLink(
  value: string,
  scheme: "tel" | "mailto",
  Icon: React.ComponentType<{ className?: string }>,
) {
  if (!value) return <Dash />;
  return (
    <a
      href={`${scheme}:${value}`}
      onClick={(e) => e.stopPropagation()}
      className="text-foreground/90 hover:text-foreground inline-flex items-center gap-1.5 underline-offset-4 hover:underline"
    >
      <Icon className="text-muted-foreground size-3.5 shrink-0" />
      <span className={scheme === "tel" ? "tabular" : "min-w-0 [overflow-wrap:anywhere]"}>
        {value}
      </span>
    </a>
  );
}

export function ContactsTab({ result, action }: TabProps<Contact>) {
  const phone = useIsMobile();
  return (
    <ListTab
      result={result}
      what="contacts"
      empty={{
        icon: UsersIcon,
        title: "No contacts yet",
        description: "Add the buyers, accounts and goods-in people you deal with here.",
      }}
      title="Contacts"
      describe={(contacts) => `${contacts.length} ${contacts.length === 1 ? "person" : "people"}`}
      action={action}
      noun="contacts"
      columns={phone ? phoneContactColumns : contactColumns}
      rowId={(c) => c.id}
      initialState={{ sorting: [{ id: "name", desc: false }] }}
    />
  );
}

const activityColumnHelper = createDataTableColumns<CustomerActivity>();
const activityColumns = activityColumnHelper.columns([
  activityColumnHelper.accessor("occurredOn", {
    header: head("Date"),
    cell: (info) => (
      <span className="tabular whitespace-nowrap">{formatDate(info.getValue())}</span>
    ),
    sortFn: "basic",
  }),
  activityColumnHelper.accessor("contactName", {
    header: "Contact",
    cell: (info) => muted(info.getValue()),
  }),
  activityColumnHelper.accessor("outcomeCode", {
    header: "Outcome",
    cell: (info) => {
      const code = info.getValue();
      return code ? <OutcomeName code={code} /> : <Dash />;
    },
  }),
  activityColumnHelper.accessor("notes", {
    header: "Notes",
    cell: (info) => (
      <span className="block whitespace-pre-line">{info.getValue() || <Dash />}</span>
    ),
    // The notes are what the log is read for: they take the room the other columns leave.
    meta: { cellClassName: "w-full" },
  }),
  activityColumnHelper.accessor("loggedBy", {
    header: "Logged by",
    cell: (info) => muted(info.getValue()),
  }),
]);

/** What came of a call, in the words Setup gives its code. */
function OutcomeName({ code }: { readonly code: string }) {
  const outcomes = useListed(outcomeCodesAtom);
  return <>{outcomes.find((o) => o.code === code)?.description || code}</>;
}

/** Calls, visits and emails with the account, newest first. */
export function ContactLogTab({ result, action }: TabProps<CustomerActivity>) {
  return (
    <ListTab
      result={result}
      what="the contact log"
      empty={{
        icon: MessageSquareTextIcon,
        title: "No contacts logged",
        description:
          "Log calls, visits and emails with this account to keep a history of who said what.",
      }}
      title="Contact log"
      describe={(log) => `${log.length} ${log.length === 1 ? "contact" : "contacts"}, newest first`}
      action={action}
      noun="log entries"
      columns={activityColumns}
      rowId={(a) => a.id}
      initialState={{ sorting: [{ id: "occurredOn", desc: true }] }}
    />
  );
}

/**
 * The account's delivery addresses, deactivated ones last and greyed. `addAddress` is the
 * "Add address" button, absent for staff who may not add one; `canEdit` shows each card's
 * actions.
 */
export function AddressesTab({
  result,
  customerCode,
  addAddress,
  canEdit,
}: {
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<DeliveryAddress>, unknown>;
  readonly customerCode: CustomerCode;
  readonly addAddress: ReactNode;
  readonly canEdit: boolean;
}) {
  return (
    <TabResult result={result} what="delivery addresses">
      {(addresses) =>
        addresses.length === 0 ? (
          <Panel>
            <EmptyMessage
              icon={MapPinIcon}
              title="No delivery addresses"
              description="Goods ship to the billing address. Add one when they go somewhere else; the default one is the ship-to for new orders, quotes and freight."
              action={addAddress}
            />
          </Panel>
        ) : (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-muted-foreground text-sm">
                {addresses.some((a) => a.isDefault && a.active)
                  ? "New orders, quotes and freight use the Default address unless changed."
                  : "None is the default, so new orders ship to the billing address unless changed."}
              </p>
              {addAddress}
            </div>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {[...addresses]
                .sort((a, b) => Number(b.active) - Number(a.active) || a.number - b.number)
                .map((a) => (
                  <AddressCard
                    key={a.id}
                    address={a}
                    actions={
                      canEdit ? (
                        <DeliveryAddressActions customerCode={customerCode} address={a} />
                      ) : null
                    }
                  />
                ))}
            </div>
          </div>
        )
      }
    </TabResult>
  );
}

interface Tag {
  readonly text: string;
  readonly title?: string | undefined;
  /** It changes how goods ship there. */
  readonly warns?: boolean;
}

/** What is set on the address itself, in the order its card shows it. */
const addressTags = (a: DeliveryAddress) => {
  const tags: ReadonlyArray<Tag | "" | false | null> = [
    a.taxCode && { text: `Tax ${a.taxCode}` },
    a.deliveryCode && { text: `Delivery ${a.deliveryCode}` },
    a.zoneCode && { text: `Zone ${a.zoneCode}` },
    (a.carrierName || a.freightBillTo) && {
      text: a.carrierName ? `Carrier ${a.carrierName}` : "Third-party freight",
      title: a.freightBillTo ? `Bill freight to ${a.freightBillTo}` : undefined,
    },
    a.tradeDelivery && { text: "Trade" },
    a.alwaysBlind && { text: "Always blind", warns: true },
    a.notifyBeforeShipping && { text: "Notify first", warns: true },
    a.invoiceBeforeShipping && { text: "Invoice first", warns: true },
    a.driverNote && { text: "Driver note", title: a.driverNote },
    ...a.deliveryRestrictions.map((r) => ({ text: restrictionLabels[r], warns: true })),
  ];
  return tags.filter((tag) => !!tag);
};

function AddressCard({
  address: a,
  actions,
}: {
  readonly address: DeliveryAddress;
  readonly actions: ReactNode;
}) {
  const showPrices = useAccess().can("prices.view");
  const lines = [...a.addressLines.filter(Boolean), ...formatPlace(a)];
  const tags = addressTags(a);
  return (
    <section
      aria-label={`Address ${a.number}`}
      className={cn(
        "bg-card shadow-card flex min-w-0 flex-col gap-3 rounded-xl p-4",
        !a.active && "opacity-60",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="bg-muted text-muted-foreground flex size-7 shrink-0 items-center justify-center rounded-md font-mono text-xs font-semibold">
            {a.number}
          </span>
          <h3 className="truncate text-sm font-semibold">{a.name || "Unnamed address"}</h3>
          {a.shortName && a.shortName !== a.name && (
            <span className="text-muted-foreground truncate text-xs">{a.shortName}</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {showPrices && <AddressPricesButton address={a} />}
          {a.isDefault && (
            <StatusBadge tone="brand">
              <StarIcon className="-ml-0.5 size-3" />
              Default
            </StatusBadge>
          )}
          {!a.active && <StatusBadge tone="neutral">Inactive</StatusBadge>}
          {a.active && a.location === null && (
            <StatusBadge tone="warning">Not on the map</StatusBadge>
          )}
          {actions}
        </div>
      </div>
      <address className="text-muted-foreground text-[13px] leading-relaxed not-italic">
        <MapLink lines={lines}>
          {lines.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </MapLink>
      </address>
      {a.active && (
        <AddressTaxNote
          customerCode={a.customerCode}
          address={a}
          className="px-2.5 py-2 text-[13px]"
        />
      )}
      {(a.contactName || a.contactEmail) && (
        <div className="text-muted-foreground flex flex-col items-start gap-1 text-[13px]">
          {a.contactName && (
            <span className="flex items-center gap-1.5">
              <UserIcon className="size-3.5 shrink-0" aria-label="Contact" />
              {a.contactName}
            </span>
          )}
          {a.contactEmail && (
            <a
              href={`mailto:${a.contactEmail}`}
              className="flex max-w-full items-center gap-1.5 hover:underline"
            >
              <MailIcon className="size-3.5 shrink-0" />
              <span className="truncate">{a.contactEmail}</span>
            </a>
          )}
        </div>
      )}
      {(a.phone || tags.length > 0) && (
        <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t pt-3">
          {a.phone && (
            <span className="text-muted-foreground mr-1 inline-flex items-center gap-1 text-xs tabular">
              <PhoneIcon className="size-3" />
              {a.phone}
            </span>
          )}
          {tags.map(({ text, title, warns }) => (
            <span
              key={text}
              className={cn(
                "rounded px-1.5 py-0.5 text-[11px]",
                warns
                  ? "bg-warning-soft text-warning-ink font-medium"
                  : "bg-muted text-muted-foreground",
              )}
              title={title}
            >
              {text}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

type TaskState = "done" | "overdue" | "open";

const taskState = (t: CrmTask, today: string): TaskState =>
  t.completedAt ? "done" : t.dueOn < today ? "overdue" : "open";

const taskStateMeta: Record<TaskState, { label: string; tone: Tone }> = {
  overdue: { label: "Overdue", tone: "critical" },
  open: { label: "Open", tone: "info" },
  done: { label: "Done", tone: "success" },
};

const taskColumnHelper = createDataTableColumns<CrmTask>();
const taskColumns = taskColumnHelper.columns([
  taskColumnHelper.accessor((t) => taskState(t, todayIso()), {
    id: "state",
    header: head("Status"),
    cell: (info) => {
      const meta = taskStateMeta[info.getValue()];
      return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>;
    },
  }),
  taskColumnHelper.accessor("dueOn", {
    header: head("Due"),
    cell: (info) => {
      const t = info.row.original;
      return (
        <div className={cellWithNote}>
          <span className="tabular">{formatDate(t.dueOn)}</span>
          {!t.completedAt && (
            <span
              data-aside="note"
              className={cn(
                "text-xs",
                t.dueOn < todayIso() ? "text-critical-ink" : "text-muted-foreground",
              )}
            >
              {formatDue(t.dueOn)}
            </span>
          )}
        </div>
      );
    },
  }),
  taskColumnHelper.accessor("taskType", {
    header: head("Task"),
    cell: (info) => {
      const { specNo, taskType } = info.row.original;
      return (
        <span className="font-medium">
          {taskType}
          {specNo && <span className="text-muted-foreground font-normal"> · item {specNo}</span>}
        </span>
      );
    },
  }),
  taskColumnHelper.accessor(
    (t) => (t.completedAt && t.completionNote ? t.completionNote : t.notes),
    {
      id: "notes",
      header: "Notes",
      cell: (info) => (
        <OneLine fill className="text-muted-foreground">
          {info.getValue()}
        </OneLine>
      ),
      meta: { label: "Notes", cellClassName: fillColumn },
    },
  ),
  taskColumnHelper.accessor("assignedTo", {
    header: head("Assigned to"),
    cell: (info) => {
      const email = info.getValue();
      return email ? (
        <span className="text-muted-foreground" title={email}>
          {email.split("@")[0]}
        </span>
      ) : (
        <Dash />
      );
    },
  }),
  taskColumnHelper.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: ({ row }) => <CrmTaskActions task={row.original} />,
    meta: { align: "right" },
  }),
]);

const taskOrder: Record<TaskState, number> = { overdue: 0, open: 1, done: 2 };

/** Overdue first, then open by due date, then done (latest first). */
const inTaskOrder = (tasks: ReadonlyArray<CrmTask>) => {
  const today = todayIso();
  return [...tasks].sort((a, b) => {
    const sa = taskState(a, today);
    const sb = taskState(b, today);
    if (sa !== sb) return taskOrder[sa] - taskOrder[sb];
    return sa === "done" ? b.dueOn.localeCompare(a.dueOn) : a.dueOn.localeCompare(b.dueOn);
  });
};

export function TasksTab({ result, action }: TabProps<CrmTask>) {
  return (
    <ListTab
      result={result}
      what="CRM tasks"
      empty={{
        icon: ClipboardListIcon,
        title: "No CRM tasks",
        description: "Follow-ups for this account (calls, visits, samples) will show here.",
      }}
      title="CRM tasks"
      describe={(tasks) => {
        const open = tasks.filter((t) => !t.completedAt).length;
        return `${open} open · ${tasks.length - open} done`;
      }}
      action={action}
      noun="tasks"
      columns={taskColumns}
      rowId={(t) => t.id}
      order={inTaskOrder}
    />
  );
}
