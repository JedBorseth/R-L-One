import { useAtomValue } from "@effect/atom-react";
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
import { type ReactNode, useMemo } from "react";
import { Code, EmptyMessage, Panel, StatusBadge, type Tone } from "@/components/app/page";
import { TrendChart } from "@/components/charts/charts";
import { CrmTaskActions } from "@/components/crm/crm-task-dialogs";
import { ContactActions } from "@/components/customers/add-contact-dialog";
import {
  DeliveryAddressActions,
  restrictionLabels,
} from "@/components/customers/delivery-address-dialog";
import { RECORD_ROWS, RecordTable } from "@/components/customers/record-table";
import { AddressTaxNote } from "@/components/customers/tax-warning";
import { cellWithNote } from "@/components/data-table/condensed";
import {
  DataTableColumnHeader,
  DataTableSkeleton,
  useDataTable,
} from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { signedValue } from "@/components/invoices/invoice-meta";
import { OrderLink } from "@/components/links";
import { MapLink } from "@/components/map-link";
import { fillColumn, OneLine, wrapsWithin } from "@/components/one-line";
import { OrderStatusBadge } from "@/components/orders/order-status";
import { AddressPricesButton } from "@/components/prices/address-prices-dialog";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import {
  formatDate,
  formatDue,
  formatMoneyCompact,
  formatMoneyIn,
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

/* -------------------------------------------------------------------------------------------- */
/* Shared                                                                                       */
/* -------------------------------------------------------------------------------------------- */

/** Render one tab's list result: skeleton, failure message, or the rows. */
function TabResult<A>({
  result,
  what,
  columns = 5,
  children,
}: {
  readonly result: AsyncResult.AsyncResult<A, unknown>;
  readonly what: string;
  readonly columns?: number;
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

const muted = (value: string) =>
  value ? <span className="text-muted-foreground">{value}</span> : <Dash />;

const Dash = () => <span className="text-muted-foreground/60">—</span>;

/* -------------------------------------------------------------------------------------------- */
/* Orders                                                                                       */
/* -------------------------------------------------------------------------------------------- */

const CustomerPo = ({ po }: { readonly po: string }) =>
  po ? <span className={wrapsWithin}>{po}</span> : <Dash />;

const orderColumnHelper = createDataTableColumns<SalesOrderSummary>();
const orderColumns = orderColumnHelper.columns([
  orderColumnHelper.accessor("customerPo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer PO" />,
    cell: (info) => <CustomerPo po={info.getValue()} />,
    enableSorting: false,
  }),
  orderColumnHelper.accessor("orderNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Order" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    sortFn: "basic",
  }),
  orderColumnHelper.accessor("orderDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Date" />,
    cell: (info) => <span className="tabular">{formatDate(info.getValue())}</span>,
    meta: { label: "Date", priority: 2 },
  }),
  orderColumnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => (
      <OrderStatusBadge
        status={info.getValue()}
        undelivered={info.row.original.undelivered}
        closedShort={info.row.original.closedShort}
      />
    ),
  }),
  orderColumnHelper.accessor("lineCount", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Lines" />,
    meta: { label: "Lines", align: "right", priority: 3 },
    sortFn: "basic",
  }),
  orderColumnHelper.accessor("nextDueOn", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Next due" />,
    cell: (info) => {
      const due = info.getValue();
      return due ? <span className="tabular">{formatDate(due)}</span> : <Dash />;
    },
  }),
  orderColumnHelper.accessor("outstandingValue", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Outstanding" />,
    cell: (info) => {
      const value = info.getValue();
      return value !== null && value > 0 ? formatMoneyIn(value, info.row.original) : <Dash />;
    },
    meta: { align: "right" },
    sortFn: "basic",
  }),
  orderColumnHelper.accessor("orderValue", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value" />,
    cell: (info) => (
      <span className="font-medium">{formatMoneyIn(info.getValue(), info.row.original)}</span>
    ),
    meta: { label: "Value", align: "right", priority: 1 },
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

export function OrdersTab({
  result,
}: {
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<SalesOrderSummary> | null, unknown>;
}) {
  return (
    <TabResult result={result} what="orders" columns={7}>
      {(orders) => <OrdersContent orders={orders ?? []} />}
    </TabResult>
  );
}

function OrdersContent({ orders }: { readonly orders: ReadonlyArray<SalesOrderSummary> }) {
  const showMoney = useAccess().can("prices.view");
  const byMonth = useMemo(() => orderValueByMonth(orders), [orders]);
  const total = byMonth.reduce((sum, m) => sum + m.value, 0);
  const someUsd = orders.some((o) => o.currencyCode !== "CAD");
  const table = useDataTable({
    data: orders,
    columns: orderColumns,
    pageSize: RECORD_ROWS,
    getRowId: (o) => String(o.orderNo),
    ...(showMoney ? {} : { initialState: { columnVisibility: orderMoneyHidden } }),
  });

  if (orders.length === 0) {
    return (
      <Panel>
        <EmptyMessage
          icon={ShoppingCartIcon}
          title="No orders yet"
          description="Sales orders for this account will show here."
        />
      </Panel>
    );
  }
  const first = byMonth[0];
  const last = byMonth[byMonth.length - 1];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {showMoney && (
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
      )}
      <Panel title="Orders" description={`${orders.length} on file, newest first`}>
        <RecordTable
          table={table}
          noun="orders"
          linkColumn="orderNo"
          getRowLink={(o) => ({ to: "/orders/$orderNo", params: { orderNo: String(o.orderNo) } })}
        />
      </Panel>
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Invoices                                                                                     */
/* -------------------------------------------------------------------------------------------- */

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
    header: ({ column }) => <DataTableColumnHeader column={column} title="Number" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    sortFn: "basic",
  }),
  invoiceColumnHelper.accessor("invoiceDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Date" />,
    cell: (info) => <span className="tabular">{formatDate(info.getValue())}</span>,
  }),
  invoiceColumnHelper.accessor("type", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Type" />,
    cell: (info) => (
      <span className={cn(info.getValue() === "credit_note" && "text-serious-ink")}>
        {invoiceTypeLabel[info.getValue()]}
      </span>
    ),
    meta: { label: "Type", priority: 2 },
  }),
  invoiceColumnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => {
      const meta = invoiceStatusMeta[info.getValue()];
      return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>;
    },
  }),
  invoiceColumnHelper.accessor("customerPo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer PO" />,
    cell: (info) => <CustomerPo po={info.getValue()} />,
    meta: { label: "Customer PO", priority: 2 },
    enableSorting: false,
  }),
  invoiceColumnHelper.accessor("salesOrderNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Order" />,
    cell: (info) => {
      const no = info.getValue();
      return no ? <OrderLink orderNo={no} /> : <Dash />;
    },
    meta: { label: "Order", priority: 1 },
    sortFn: "basic",
  }),
  invoiceColumnHelper.accessor((row) => signedValue(row, row.goodsTotal), {
    id: "goodsTotal",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Goods" />,
    cell: (info) => (
      <span className="text-muted-foreground">
        {formatMoneyIn(info.getValue(), info.row.original)}
      </span>
    ),
    meta: { label: "Goods", align: "right", priority: 3 },
    sortFn: "basic",
  }),
  invoiceColumnHelper.accessor((row) => signedValue(row, row.total), {
    id: "total",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Total" />,
    cell: (info) => (
      <span className="font-medium">{formatMoneyIn(info.getValue(), info.row.original)}</span>
    ),
    meta: { align: "right" },
    sortFn: "basic",
  }),
]);

/** Invoice columns hidden from users without `prices.view` (the server sends them null). */
const invoiceMoneyHidden = { goodsTotal: false, total: false };

export function InvoicesTab({
  result,
}: {
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<InvoiceSummary> | null, unknown>;
}) {
  return (
    <TabResult result={result} what="invoices" columns={7}>
      {(invoices) => <InvoicesContent invoices={invoices ?? []} />}
    </TabResult>
  );
}

function InvoicesContent({ invoices }: { readonly invoices: ReadonlyArray<InvoiceSummary> }) {
  const showMoney = useAccess().can("prices.view");
  const table = useDataTable({
    data: invoices,
    columns: invoiceColumns,
    pageSize: RECORD_ROWS,
    getRowId: (i) => String(i.invoiceNo),
    ...(showMoney ? {} : { initialState: { columnVisibility: invoiceMoneyHidden } }),
  });
  if (invoices.length === 0) {
    return (
      <Panel>
        <EmptyMessage
          icon={ReceiptTextIcon}
          title="No invoices yet"
          description="Invoices and credit notes appear once goods are shipped."
        />
      </Panel>
    );
  }
  return (
    <Panel
      title="Invoices and credit notes"
      description={`${invoices.length} on file · credit notes shown negative`}
    >
      <RecordTable
        table={table}
        noun="invoices"
        linkColumn="invoiceNo"
        getRowLink={(i) => ({
          to: "/invoices/$invoiceNo",
          params: { invoiceNo: String(i.invoiceNo) },
        })}
      />
    </Panel>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Contacts                                                                                     */
/* -------------------------------------------------------------------------------------------- */

const fullName = (c: Contact) =>
  [c.salutation, c.forename, c.surname].filter((p) => p.trim()).join(" ");

const contactColumnHelper = createDataTableColumns<Contact>();
const contactColumns = contactColumnHelper.columns([
  contactColumnHelper.accessor((c) => `${c.surname} ${c.forename}`, {
    id: "name",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Name" />,
    cell: (info) => <span className="font-medium">{fullName(info.row.original)}</span>,
  }),
  contactColumnHelper.accessor((c) => [c.jobTitle, c.position].filter(Boolean).join(" · "), {
    id: "job",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Job" />,
    cell: (info) => muted(info.getValue()),
    meta: { label: "Job", priority: 1 },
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
  contactColumnHelper.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: ({ row }) => <ContactActions contact={row.original} />,
    meta: { align: "right" },
  }),
]);

/** What the contact is sent. */
function ContactGets({ contact: c }: { readonly contact: Contact }) {
  return (
    <>
      {c.getsInvoices && <StatusBadge tone="neutral">Invoices</StatusBadge>}
      {c.getsAcknowledgements && <StatusBadge tone="neutral">Acknowledgements</StatusBadge>}
      {c.getsPickupNotices && <StatusBadge tone="neutral">Pickups</StatusBadge>}
      {c.getsPriceLetters && <StatusBadge tone="neutral">Price letters</StatusBadge>}
      {c.excludeFromMailshots && <StatusBadge tone="neutral">No mailshots</StatusBadge>}
    </>
  );
}

/**
 * On a phone, each person's numbers and email one under the other: side by side they are
 * squeezed to a few letters a line.
 */
const phoneContactColumns = contactColumnHelper.columns([
  contactColumnHelper.accessor((c) => `${c.surname} ${c.forename}`, {
    id: "name",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Contact" />,
    cell: (info) => {
      const c = info.row.original;
      const job = [c.jobTitle, c.position].filter(Boolean).join(" · ");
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
  contactColumnHelper.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: ({ row }) => <ContactActions contact={row.original} />,
    meta: { align: "right" },
  }),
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

export function ContactsTab({
  result,
  addContact,
}: {
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<Contact>, unknown>;
  readonly addContact: ReactNode;
}) {
  return (
    <TabResult result={result} what="contacts">
      {(contacts) => <ContactsContent contacts={contacts} addContact={addContact} />}
    </TabResult>
  );
}

function ContactsContent({
  contacts,
  addContact,
}: {
  readonly contacts: ReadonlyArray<Contact>;
  readonly addContact: ReactNode;
}) {
  const phone = useIsMobile();
  const table = useDataTable({
    data: contacts,
    columns: phone ? phoneContactColumns : contactColumns,
    pageSize: RECORD_ROWS,
    getRowId: (c) => String(c.id),
    initialState: { sorting: [{ id: "name", desc: false }] },
  });
  if (contacts.length === 0) {
    return (
      <Panel>
        <EmptyMessage
          icon={UsersIcon}
          title="No contacts yet"
          description="Add the buyers, accounts and goods-in people you deal with here."
          action={addContact}
        />
      </Panel>
    );
  }
  return (
    <Panel
      title="Contacts"
      description={`${contacts.length} ${contacts.length === 1 ? "person" : "people"}`}
      action={addContact}
    >
      <RecordTable table={table} noun="contacts" />
    </Panel>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Contact log                                                                                  */
/* -------------------------------------------------------------------------------------------- */

const activityColumnHelper = createDataTableColumns<CustomerActivity>();
const activityColumns = activityColumnHelper.columns([
  activityColumnHelper.accessor("occurredOn", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Date" />,
    cell: (info) => (
      <span className="tabular whitespace-nowrap">{formatDate(info.getValue())}</span>
    ),
    sortFn: "basic",
  }),
  activityColumnHelper.accessor("contactName", {
    header: "Contact",
    cell: (info) => muted(info.getValue() ?? ""),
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
    meta: { wrap: true, cellClassName: "w-full" },
  }),
  activityColumnHelper.accessor("loggedBy", {
    header: "Logged by",
    cell: (info) => muted(info.getValue() ?? ""),
  }),
]);

/** What came of a call, in the words Setup gives its code. */
function OutcomeName({ code }: { readonly code: string }) {
  const outcomes = AsyncResult.getOrElse(useAtomValue(outcomeCodesAtom), () => []);
  return <>{outcomes.find((o) => o.code === code)?.description || code}</>;
}

/** Calls, visits and emails with the account, newest first. */
export function ContactLogTab({
  result,
  logActivity,
}: {
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<CustomerActivity>, unknown>;
  readonly logActivity: ReactNode;
}) {
  return (
    <TabResult result={result} what="the contact log">
      {(activities) => <ContactLogContent activities={activities} logActivity={logActivity} />}
    </TabResult>
  );
}

function ContactLogContent({
  activities,
  logActivity,
}: {
  readonly activities: ReadonlyArray<CustomerActivity>;
  readonly logActivity: ReactNode;
}) {
  const table = useDataTable({
    data: activities,
    columns: activityColumns,
    pageSize: RECORD_ROWS,
    getRowId: (a) => String(a.id),
    initialState: { sorting: [{ id: "occurredOn", desc: true }] },
  });
  if (activities.length === 0) {
    return (
      <Panel>
        <EmptyMessage
          icon={MessageSquareTextIcon}
          title="No contacts logged"
          description="Log calls, visits and emails with this account to keep a history of who said what."
          action={logActivity}
        />
      </Panel>
    );
  }
  return (
    <Panel
      title="Contact log"
      description={`${activities.length} ${activities.length === 1 ? "contact" : "contacts"}, newest first`}
      action={logActivity}
    >
      <RecordTable table={table} noun="log entries" />
    </Panel>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Delivery addresses                                                                           */
/* -------------------------------------------------------------------------------------------- */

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

function AddressCard({
  address: a,
  actions,
}: {
  readonly address: DeliveryAddress;
  readonly actions: ReactNode;
}) {
  const showPrices = useAccess().can("prices.view");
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
        <MapLink lines={[...a.addressLines.filter(Boolean), ...formatPlace(a)]}>
          {[...a.addressLines.filter(Boolean), ...formatPlace(a)].map((line) => (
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
      {(a.phone ||
        a.deliveryRestrictions.length > 0 ||
        a.deliveryCode ||
        a.zoneCode ||
        a.taxCode ||
        a.tradeDelivery ||
        a.carrierName ||
        a.freightBillTo ||
        a.notifyBeforeShipping ||
        a.invoiceBeforeShipping ||
        a.driverNote ||
        a.alwaysBlind) && (
        <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t pt-3">
          {a.phone && (
            <span className="text-muted-foreground mr-1 inline-flex items-center gap-1 text-xs tabular">
              <PhoneIcon className="size-3" />
              {a.phone}
            </span>
          )}
          {a.taxCode && (
            <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[11px]">
              Tax {a.taxCode}
            </span>
          )}
          {a.deliveryCode && (
            <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[11px]">
              Delivery {a.deliveryCode}
            </span>
          )}
          {a.zoneCode && (
            <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[11px]">
              Zone {a.zoneCode}
            </span>
          )}
          {(a.carrierName || a.freightBillTo) && (
            <span
              className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[11px]"
              title={a.freightBillTo ? `Bill freight to ${a.freightBillTo}` : undefined}
            >
              {a.carrierName ? `Carrier ${a.carrierName}` : "Third-party freight"}
            </span>
          )}
          {a.tradeDelivery && (
            <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[11px]">
              Trade
            </span>
          )}
          {a.alwaysBlind && (
            <span className="bg-warning-soft text-warning-ink rounded px-1.5 py-0.5 text-[11px] font-medium">
              Always blind
            </span>
          )}
          {a.notifyBeforeShipping && (
            <span className="bg-warning-soft text-warning-ink rounded px-1.5 py-0.5 text-[11px] font-medium">
              Notify first
            </span>
          )}
          {a.invoiceBeforeShipping && (
            <span className="bg-warning-soft text-warning-ink rounded px-1.5 py-0.5 text-[11px] font-medium">
              Invoice first
            </span>
          )}
          {a.driverNote && (
            <span
              className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[11px]"
              title={a.driverNote}
            >
              Driver note
            </span>
          )}
          {a.deliveryRestrictions.map((r) => (
            <span
              key={r}
              className="bg-warning-soft text-warning-ink rounded px-1.5 py-0.5 text-[11px] font-medium"
            >
              {restrictionLabels[r]}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* CRM tasks                                                                                    */
/* -------------------------------------------------------------------------------------------- */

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
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => {
      const meta = taskStateMeta[info.getValue()];
      return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>;
    },
  }),
  taskColumnHelper.accessor("dueOn", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Due" />,
    cell: (info) => {
      const t = info.row.original;
      return (
        <div className={cellWithNote}>
          <span className="tabular">{formatDate(t.dueOn)}</span>
          {!t.completedAt && (
            <span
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
    header: ({ column }) => <DataTableColumnHeader column={column} title="Task" />,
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
      enableSorting: false,
      meta: { label: "Notes", cellClassName: fillColumn },
    },
  ),
  taskColumnHelper.accessor("assignedTo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Assigned to" />,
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

export function TasksTab({
  result,
  newTask,
}: {
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<CrmTask>, unknown>;
  readonly newTask: ReactNode;
}) {
  return (
    <TabResult result={result} what="CRM tasks">
      {(tasks) => <TasksContent tasks={tasks} newTask={newTask} />}
    </TabResult>
  );
}

function TasksContent({
  tasks,
  newTask,
}: {
  readonly tasks: ReadonlyArray<CrmTask>;
  readonly newTask: ReactNode;
}) {
  // Overdue first, then open by due date, then done (latest first).
  const sorted = useMemo(() => {
    const today = todayIso();
    return [...tasks].sort((a, b) => {
      const sa = taskState(a, today);
      const sb = taskState(b, today);
      if (sa !== sb) return taskOrder[sa] - taskOrder[sb];
      return sa === "done" ? b.dueOn.localeCompare(a.dueOn) : a.dueOn.localeCompare(b.dueOn);
    });
  }, [tasks]);
  const table = useDataTable({
    data: sorted,
    columns: taskColumns,
    pageSize: RECORD_ROWS,
    getRowId: (t) => String(t.id),
  });
  if (tasks.length === 0) {
    return (
      <Panel>
        <EmptyMessage
          icon={ClipboardListIcon}
          title="No CRM tasks"
          description="Follow-ups for this account (calls, visits, samples) will show here."
          action={newTask}
        />
      </Panel>
    );
  }
  const open = tasks.filter((t) => !t.completedAt).length;
  return (
    <Panel
      title="CRM tasks"
      description={`${open} open · ${tasks.length - open} done`}
      action={newTask}
    >
      <RecordTable table={table} noun="tasks" />
    </Panel>
  );
}
