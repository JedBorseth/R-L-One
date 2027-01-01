import { useAtomMount, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_COVER_WEEKS,
  DEFAULT_MAX_COVER_WEEKS,
  type PriceCurrency,
  type PurchaseOrderBookLine,
  type PurchaseOrderSummary,
  type Supplier,
  type SupplierAddress,
  SupplierCode,
  type SupplierContact,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, useNavigate } from "@tanstack/react-router";
import type { AsyncResult as AsyncResultOf } from "effect/reactivity/AsyncResult";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import {
  CircleAlertIcon,
  ClipboardListIcon,
  MailIcon,
  MapPinIcon,
  PencilIcon,
  UsersIcon,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  Code,
  EmptyMessage,
  LoadFailed,
  Page,
  PageHeader,
  Panel,
  RecordNotFound,
  StatusBadge,
} from "@/components/app/page";
import { PhoneNumber } from "@/components/app/phone";
import { RecordTabs } from "@/components/app/record-tabs";
import { SupplierDeliveriesPanel } from "@/components/dashboard/supplier-on-time";
import { type Column, DataTable as PlainTable } from "@/components/data-table";
import { DataTable, useDataTable } from "@/components/data-table/data-table";
import { DataTableScrollRows } from "@/components/data-table/infinite";
import { fillColumn, OneLine } from "@/components/one-line";
import { errorTag } from "@/components/purchasing/po-meta";
import { buildPoRows, poColumns } from "@/components/purchasing/po-table";
import { BoardPrices } from "@/components/suppliers/board-prices";
import {
  AddSupplierAddressDialog,
  SupplierAddressActions,
} from "@/components/suppliers/supplier-addresses";
import {
  AddSupplierContactDialog,
  contactName,
  SupplierContactActions,
} from "@/components/suppliers/supplier-contacts";
import { EditSupplierDialog } from "@/components/suppliers/supplier-form";
import { SupplierMark } from "@/components/suppliers/supplier-mark";
import { SupplierPartPrices } from "@/components/suppliers/supplier-part-prices";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeCause } from "@/lib/errors";
import {
  formatDate,
  formatInteger,
  formatMoneyCompact,
  formatMoneyIn,
  formatNumber,
  formatPlace,
  todayIso,
} from "@/lib/format";
import { recordTab, searchParams } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import {
  outstandingLinesAtom,
  supplierOnTimeQuery,
  supplierPurchaseOrdersAtom,
} from "@/rpc/purchasing";
import { supplierAddressesAtom, supplierAtom, supplierContactsAtom } from "@/rpc/suppliers";

export const Route = createFileRoute("/_staff/suppliers/$code")({
  validateSearch: searchParams(recordTab),
  component: SupplierPage,
});

const isSupplierCode = Schema.is(SupplierCode);

function SupplierPage() {
  const { code } = Route.useParams();
  const normalized = code.toUpperCase();
  if (!isSupplierCode(normalized)) return <SupplierNotFound code={code} />;
  return (
    <ClientOnly fallback={<LoadingState />}>
      <SupplierContent code={normalized} />
    </ClientOnly>
  );
}

function SupplierNotFound({ code }: { readonly code: string }) {
  return (
    <RecordNotFound kind="Supplier" id={code} back={{ to: "/suppliers", label: "All suppliers" }} />
  );
}

function LoadingState() {
  return (
    <Page>
      <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading">
        <div className="flex items-center gap-4">
          <Skeleton className="size-11 rounded-lg" />
          <div className="space-y-2">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-4 w-40" />
          </div>
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-96 rounded-xl lg:col-span-2" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </div>
    </Page>
  );
}

function SupplierContent({ code }: { readonly code: string }) {
  const atom = supplierAtom(code);
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  // The side panels need only the code: start their queries with the supplier's.
  useAtomMount(supplierPurchaseOrdersAtom(code));
  useAtomMount(outstandingLinesAtom);
  useAtomMount(supplierOnTimeQuery(todayIso(), code));
  useAtomMount(supplierContactsAtom(code));
  useAtomMount(supplierAddressesAtom(code));
  return AsyncResult.builder(result)
    .onInitial(() => <LoadingState />)
    .onFailure((cause) =>
      errorTag(cause) === "NotFound" ? (
        <SupplierNotFound code={code} />
      ) : (
        <LoadFailed what="this supplier" why={describeCause(cause)} onRetry={refresh} />
      ),
    )
    .onSuccess((supplier) => <SupplierView supplier={supplier} />)
    .render();
}

function SupplierView({ supplier }: { readonly supplier: Supplier }) {
  const { can, canCall } = useAccess();
  const { buying } = useCadRates();
  // Board prices are supplier prices: costs.
  const showPrices = canCall("listSupplierMaterials") && can("costs.view");
  // Product prices are supplier prices too: costs.
  const showPartPrices = canCall("listSupplierPartPrices") && can("costs.view");
  const [editing, setEditing] = useState(false);
  const orders = useAtomValue(supplierPurchaseOrdersAtom(supplier.code));
  const lines = useAtomValue(outstandingLinesAtom);
  const contacts = useAtomValue(supplierContactsAtom(supplier.code));
  const addresses = useAtomValue(supplierAddressesAtom(supplier.code));

  const contactCount = AsyncResult.isSuccess(contacts) ? contacts.value.length : undefined;
  const addressCount = AsyncResult.isSuccess(addresses) ? addresses.value.length : undefined;

  return (
    <Page>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <SupplierMark name={supplier.name} outworker={supplier.isOutworker} size="lg" />
            <span className="min-w-0 sm:truncate">{supplier.name}</span>
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-14">
            <Code>{supplier.code}</Code>
            <span className="text-muted-foreground/50">·</span>
            <span>{supplier.isOutworker ? "Outwork contractor" : "Supplier"}</span>
            <span className="text-muted-foreground/50">·</span>
            <StatusBadge tone={supplier.inactive ? "neutral" : "success"}>
              {supplier.inactive ? "Inactive" : "Active"}
            </StatusBadge>
          </span>
        }
        actions={
          <>
            {supplier.email && (
              <Button asChild variant="outline">
                <a href={`mailto:${supplier.email}`}>
                  <MailIcon />
                  Email
                </a>
              </Button>
            )}
            {canCall("updateSupplier") && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <PencilIcon />
                Edit
              </Button>
            )}
          </>
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <OrdersSummary
            orders={orders}
            lines={lines}
            currency={buying(supplier)}
            showCosts={can("costs.view")}
          />
          <SupplierDeliveriesPanel code={supplier.code} today={todayIso()} />
          <RecordTabs
            kind="supplier"
            recordKey={supplier.code}
            tabs={[
              {
                value: "orders",
                label: "Purchase orders",
                count: AsyncResult.isSuccess(orders) ? orders.value.length : undefined,
                content: <OrdersPanel orders={orders} lines={lines} />,
              },
              {
                value: "contacts",
                label: "Contacts",
                count: contactCount,
                content: <ContactsPanel supplier={supplier} result={contacts} />,
              },
              {
                value: "addresses",
                label: "Addresses",
                count: addressCount,
                content: <AddressesPanel supplier={supplier} result={addresses} />,
              },
              ...(showPrices
                ? [
                    {
                      value: "prices",
                      label: "Board prices",
                      content: <BoardPrices code={supplier.code} />,
                    },
                  ]
                : []),
              ...(showPartPrices
                ? [
                    {
                      value: "part-prices",
                      label: "Product prices",
                      content: (
                        <SupplierPartPrices
                          supplierCode={supplier.code}
                          currency={buying(supplier)}
                        />
                      ),
                    },
                  ]
                : []),
            ]}
            notes={{
              count: supplier.notes.trim() ? 1 : 0,
              content: (
                <Panel title="Notes">
                  {supplier.notes.trim() ? (
                    <p className="text-sm whitespace-pre-line">{supplier.notes}</p>
                  ) : (
                    <p className="text-muted-foreground text-sm">No notes on this supplier.</p>
                  )}
                </Panel>
              ),
            }}
          />
        </div>
        <DetailsPanel supplier={supplier} />
      </div>

      {canCall("updateSupplier") && (
        <EditSupplierDialog supplier={supplier} open={editing} onOpenChange={setEditing} />
      )}
    </Page>
  );
}

type Loaded<A> = AsyncResultOf<A, unknown>;

function OrdersSummary({
  orders,
  lines,
  currency,
  showCosts,
}: {
  readonly orders: Loaded<ReadonlyArray<PurchaseOrderSummary>>;
  readonly lines: Loaded<ReadonlyArray<PurchaseOrderBookLine>>;
  readonly currency: PriceCurrency;
  readonly showCosts: boolean;
}) {
  if (!AsyncResult.isSuccess(orders) || !AsyncResult.isSuccess(lines)) {
    return <Skeleton className="h-[92px] rounded-xl" />;
  }
  const rows = buildPoRows(orders.value, lines.value);
  const open = rows.filter((r) => r.status === "open" || r.status === "part_received");
  const onOrder = open.reduce((s, r) => s + (r.outstandingValue ?? 0), 0);
  const onOrderCad = open.reduce(
    (s, r) => s + (r.outstandingValue ?? 0) * (r.exchangeRate ?? currency.exchangeRate ?? 0),
    0,
  );
  const overdue = open.reduce((s, r) => s + r.overdueLines, 0);
  const lastOrder = orders.value.reduce<string | null>(
    (latest, o) => (!latest || o.orderDate > latest ? o.orderDate : latest),
    null,
  );
  return (
    <section
      className={cn(
        "bg-card shadow-card grid grid-cols-2 divide-y rounded-xl sm:divide-x sm:divide-y-0",
        showCosts ? "sm:grid-cols-4" : "sm:grid-cols-3",
      )}
    >
      <Metric label="Open POs" value={formatInteger(open.length)} />
      {showCosts && (
        <Metric
          label="On order"
          value={formatMoneyCompact(onOrder)}
          hint={
            currency.currencyCode !== "CAD"
              ? `${currency.currencyCode}, ${formatMoneyCompact(onOrderCad)} CAD`
              : undefined
          }
        />
      )}
      <Metric
        label="Overdue lines"
        value={formatInteger(overdue)}
        tone={overdue > 0 ? "critical" : undefined}
      />
      <Metric label="Last ordered" value={lastOrder ? formatDate(lastOrder) : "Never"} small />
    </section>
  );
}

function Metric({
  label,
  value,
  hint,
  tone,
  small,
}: {
  readonly label: string;
  readonly value: string;
  readonly hint?: string | undefined;
  readonly tone?: "critical" | undefined;
  readonly small?: boolean;
}) {
  return (
    <div className="px-5 py-4">
      <div className="text-muted-foreground text-xs font-medium">{label}</div>
      <div
        className={cn(
          "mt-1.5 font-semibold tracking-[-0.02em] tabular",
          small ? "text-base" : "text-xl",
          tone === "critical" && "text-critical-ink",
        )}
      >
        {value}
        {hint && <span className="text-muted-foreground ml-1 text-xs font-medium">{hint}</span>}
      </div>
    </div>
  );
}

function OrdersPanel({
  orders,
  lines,
}: {
  readonly orders: Loaded<ReadonlyArray<PurchaseOrderSummary>>;
  readonly lines: Loaded<ReadonlyArray<PurchaseOrderBookLine>>;
}) {
  return AsyncResult.builder(AsyncResult.all([orders, lines]))
    .onInitial(() => (
      <Panel>
        <Skeleton className="h-48" />
      </Panel>
    ))
    .onFailure(() => (
      <Panel>
        <EmptyMessage icon={CircleAlertIcon} title="Couldn't load purchase orders" />
      </Panel>
    ))
    .onSuccess(([o, l]) => <OrdersTable orders={o} lines={l} />)
    .render();
}

/** Purchase orders shown at a time. */
const ORDER_ROWS = 10;

function OrdersTable({
  orders,
  lines,
}: {
  readonly orders: ReadonlyArray<PurchaseOrderSummary>;
  readonly lines: ReadonlyArray<PurchaseOrderBookLine>;
}) {
  const navigate = useNavigate();
  const showCosts = useAccess().can("costs.view");
  const rows = useMemo(() => buildPoRows(orders, lines), [orders, lines]);
  const table = useDataTable({
    data: rows,
    columns: poColumns(showCosts),
    pageSize: ORDER_ROWS,
    getRowId: (r) => String(r.poNo),
    initialState: {
      sorting: [{ id: "poNo", desc: true }],
      columnVisibility: { supplier: false, supplierCode: false, type: false },
    },
  });
  return (
    <Panel contentClassName="space-y-4">
      <DataTable
        table={table}
        dense
        onRowClick={(row) =>
          navigate({ to: "/purchasing/$poNo", params: { poNo: String(row.original.poNo) } })
        }
        emptyState={
          <EmptyMessage
            icon={ClipboardListIcon}
            title="No purchase orders"
            description="Orders placed with this supplier show here."
          />
        }
      />
      {rows.length > ORDER_ROWS && (
        <DataTableScrollRows table={table} noun="purchase orders" step={ORDER_ROWS} />
      )}
    </Panel>
  );
}

function ContactsPanel({
  supplier,
  result,
}: {
  readonly supplier: Supplier;
  readonly result: Loaded<ReadonlyArray<SupplierContact>>;
}) {
  const { canCall } = useAccess();
  const canEdit = canCall("updateSupplierContact");
  const count = AsyncResult.isSuccess(result) ? result.value.length : undefined;
  return (
    <Panel
      title="Contacts"
      action={
        count !== undefined &&
        canCall("createSupplierContact") && (
          <AddSupplierContactDialog
            supplierCode={supplier.code}
            supplierName={supplier.name}
            firstContact={count === 0}
          />
        )
      }
      contentClassName="p-0"
    >
      {AsyncResult.builder(result)
        .onInitial(() => (
          <div className="space-y-3 p-5">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ))
        .onFailure(() => <EmptyMessage icon={CircleAlertIcon} title="Couldn't load contacts" />)
        .onSuccess((contacts) =>
          contacts.length === 0 ? (
            <EmptyMessage
              icon={UsersIcon}
              title="No contacts"
              description="People you deal with at this supplier show here."
            />
          ) : (
            <div className="px-5 pb-4">
              <PlainTable
                rows={contacts}
                columns={contactColumns(contacts, canEdit)}
                rowKey={(c) => c.id}
                label="Contacts"
              />
            </div>
          ),
        )
        .render()}
    </Panel>
  );
}

const contactColumns = (
  contacts: ReadonlyArray<SupplierContact>,
  canEdit: boolean,
): ReadonlyArray<Column<SupplierContact>> => [
  {
    header: "Name",
    cell: (c) => <span className="font-medium">{contactName(c)}</span>,
    sort: contactName,
  },
  ...(contacts.some((c) => c.contactCode)
    ? [
        {
          header: "Code",
          priority: 3 as const,
          cell: (c: SupplierContact) =>
            c.contactCode ? <Code>{c.contactCode}</Code> : <OneLine />,
          sort: (c: SupplierContact) => c.contactCode,
        },
      ]
    : []),
  {
    header: "Job title",
    priority: 2,
    cell: (c) => <OneLine text={c.jobTitle} />,
    sort: (c) => c.jobTitle,
  },
  {
    header: "Used for",
    cell: (c) => (
      <span className="flex flex-wrap items-center gap-1">
        {c.isMain && <StatusBadge tone="info">Main</StatusBadge>}
        {c.isRemittance && <StatusBadge tone="neutral">Remittances</StatusBadge>}
        {c.getsPurchaseOrders && <StatusBadge tone="neutral">Purchase orders</StatusBadge>}
        {c.getsQuoteRequests && <StatusBadge tone="neutral">Quote requests</StatusBadge>}
      </span>
    ),
  },
  {
    header: "Phone",
    cell: (c) => <ContactLink kind="tel" value={c.phone} />,
    sort: (c) => c.phone,
  },
  {
    header: "Mobile",
    priority: 1,
    cell: (c) => <ContactLink kind="tel" value={c.mobile} />,
    sort: (c) => c.mobile,
  },
  ...(contacts.some((c) => c.fax)
    ? [
        {
          header: "Fax",
          priority: 3 as const,
          cell: (c: SupplierContact) => <OneLine text={c.fax} />,
          sort: (c: SupplierContact) => c.fax,
        },
      ]
    : []),
  {
    header: "Email",
    cell: (c) => <ContactLink kind="mailto" value={c.email} />,
    sort: (c) => c.email,
  },
  ...(canEdit
    ? [
        {
          header: "",
          cell: (c: SupplierContact) => <SupplierContactActions contact={c} />,
        },
      ]
    : []),
];

/** A number to call or an address to write to; a dash for none. */
function ContactLink({
  kind,
  value,
}: {
  readonly kind: "tel" | "mailto";
  readonly value: string | null | undefined;
}) {
  if (!value) return <OneLine />;
  if (kind === "tel") return <PhoneNumber value={value} />;
  return (
    <a href={`${kind}:${value}`} className="tabular underline-offset-4 hover:underline">
      {value}
    </a>
  );
}

function AddressesPanel({
  supplier,
  result,
}: {
  readonly supplier: Supplier;
  readonly result: Loaded<ReadonlyArray<SupplierAddress>>;
}) {
  const { canCall } = useAccess();
  return (
    <div className="flex flex-col gap-4">
      {canCall("createSupplierAddress") && (
        <div className="flex justify-end">
          <AddSupplierAddressDialog
            supplierCode={supplier.code}
            supplierName={supplier.name}
            supplierCountry={supplier.country}
          />
        </div>
      )}
      <AddressTable result={result} canEdit={canCall("updateSupplierAddress")} />
    </div>
  );
}

function AddressTable({
  result,
  canEdit,
}: {
  readonly result: Loaded<ReadonlyArray<SupplierAddress>>;
  readonly canEdit: boolean;
}) {
  return AsyncResult.builder(result)
    .onInitial(() => <Skeleton className="h-32 rounded-xl" />)
    .onFailure(() => (
      <Panel>
        <EmptyMessage icon={CircleAlertIcon} title="Couldn't load addresses" />
      </Panel>
    ))
    .onSuccess((addresses) =>
      addresses.length === 0 ? (
        <Panel>
          <EmptyMessage
            icon={MapPinIcon}
            title="No order or collection addresses"
            description="Purchase orders go to the supplier's main address."
          />
        </Panel>
      ) : (
        <Panel>
          <PlainTable
            rows={addresses}
            columns={addressColumns(canEdit)}
            rowKey={(a) => a.id}
            label="Addresses"
            rowProps={(a) => (a.active ? {} : { className: "opacity-60" })}
          />
        </Panel>
      ),
    )
    .render();
}

const addressText = (a: SupplierAddress) =>
  [...a.addressLines, ...formatPlace(a)].filter(Boolean).join(", ");

const addressColumns = (canEdit: boolean): ReadonlyArray<Column<SupplierAddress>> => [
  { header: "No.", numeric: true, cell: (a) => a.number, sort: (a) => a.number },
  {
    header: "Name",
    cell: (a) => (
      <span className="font-medium">
        <OneLine text={a.name || "Unnamed"} />
      </span>
    ),
    sort: (a) => a.name,
  },
  {
    header: "Address",
    wrap: true,
    className: fillColumn,
    cell: (a) => <address className="not-italic">{addressText(a) || "—"}</address>,
    sort: addressText,
  },
  {
    header: "Phone",
    priority: 1,
    cell: (a) => <ContactLink kind="tel" value={a.phone} />,
    sort: (a) => a.phone,
  },
  {
    header: "Status",
    cell: (a) =>
      a.active ? (
        <StatusBadge tone="success">Active</StatusBadge>
      ) : (
        <StatusBadge tone="neutral">Inactive</StatusBadge>
      ),
    sort: (a) => (a.active ? "Active" : "Inactive"),
  },
  ...(canEdit
    ? [
        {
          header: "",
          cell: (a: SupplierAddress) => <SupplierAddressActions address={a} />,
        },
      ]
    : []),
];

function DetailsPanel({ supplier }: { readonly supplier: Supplier }) {
  const address = [...supplier.addressLines, ...formatPlace(supplier)];
  const currency = useCadRates().buying(supplier);
  return (
    <Panel title="Details">
      <dl className="divide-border/70 divide-y text-sm">
        <Detail label="Phone">
          {supplier.phone ? <PhoneNumber value={supplier.phone} /> : null}
        </Detail>
        <Detail label="Fax">{supplier.fax || null}</Detail>
        <Detail label="Email">
          {supplier.email ? (
            <a href={`mailto:${supplier.email}`} className="hover:underline">
              {supplier.email}
            </a>
          ) : null}
        </Detail>
        <Detail label="PO email">{supplier.poEmail || null}</Detail>
        <Detail label="Currency">
          <Code>{supplier.currencyCode}</Code>
        </Detail>
        <Detail label="Tax code">
          {supplier.taxCode ? <Code>{supplier.taxCode}</Code> : null}
        </Detail>
        <Detail label="Buyer">
          {supplier.buyerCode ? <Code>{supplier.buyerCode}</Code> : null}
        </Detail>
        <Detail label="Home or import">
          {supplier.homeImport === "import" ? "Import" : "Home"}
        </Detail>
        <Detail label="Default nominal">{supplier.defaultNominal || null}</Detail>
        <Detail label="Payment terms">{supplier.paymentTerms || null}</Detail>
        <Detail label="Main contact">{supplier.mainContactName}</Detail>
        <Detail label="Board orders">
          {`${formatNumber(supplier.boardMinMsf)} MSF minimum${
            supplier.boardSmallOrderPremium === null
              ? ""
              : ` (${formatMoneyIn(supplier.boardSmallOrderPremium, currency)} under it)`
          }, ships ±${formatNumber(supplier.boardTolerancePct)}%${
            supplier.boardLeadDays === null
              ? ""
              : `, ${formatNumber(supplier.boardLeadDays)} days' lead time`
          }${supplier.boardBreaksPerOrder ? ", price breaks on the whole order" : ""}`}
        </Detail>
        <Detail label="Stock sheet cover">
          {`Order ${formatNumber(supplier.boardCoverWeeks ?? DEFAULT_COVER_WEEKS)} weeks, at most ${formatNumber(
            supplier.boardMaxCoverWeeks ?? DEFAULT_MAX_COVER_WEEKS,
          )}`}
        </Detail>
        <Detail label="Added">{formatDate(supplier.createdAt)}</Detail>
      </dl>
      <div className="mt-5">
        <div className="text-muted-foreground mb-1.5 text-xs font-medium">Address</div>
        {address.length > 0 ? (
          <address className="text-sm leading-relaxed not-italic">
            {address.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </address>
        ) : (
          <span className="text-muted-foreground text-sm">No address on file</span>
        )}
      </div>
    </Panel>
  );
}

function Detail({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2 first:pt-0">
      <dt className="text-muted-foreground shrink-0">{label}</dt>
      <dd className="min-w-0 truncate text-right">
        {children ?? <span className="text-muted-foreground/60">—</span>}
      </dd>
    </div>
  );
}
