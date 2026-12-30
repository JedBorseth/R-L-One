import { useAtomMount, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_COVER_WEEKS,
  DEFAULT_MAX_COVER_WEEKS,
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
  PhoneIcon,
  PrinterIcon,
  SmartphoneIcon,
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
import { RecordTabs } from "@/components/app/record-tabs";
import { SupplierDeliveriesPanel } from "@/components/dashboard/supplier-on-time";
import { DataTable, useDataTable } from "@/components/data-table/data-table";
import { DataTableScrollRows } from "@/components/data-table/infinite";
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
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import {
  formatDate,
  formatInteger,
  formatMoney,
  formatMoneyCompact,
  formatNumber,
  formatPlace,
  initials,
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
        <LoadFailed what="this supplier" onRetry={refresh} />
      ),
    )
    .onSuccess((supplier) => <SupplierView supplier={supplier} />)
    .render();
}

function SupplierView({ supplier }: { readonly supplier: Supplier }) {
  const { can, canCall } = useAccess();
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
            <span className="min-w-0 truncate">{supplier.name}</span>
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
            currency={supplier.currencyCode}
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
                          currency={supplier.currencyCode}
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
  readonly currency: string;
  readonly showCosts: boolean;
}) {
  if (!AsyncResult.isSuccess(orders) || !AsyncResult.isSuccess(lines)) {
    return <Skeleton className="h-[92px] rounded-xl" />;
  }
  const rows = buildPoRows(orders.value, lines.value);
  const open = rows.filter((r) => r.status === "open" || r.status === "part_received");
  const onOrder = open.reduce((s, r) => s + (r.outstandingValue ?? 0), 0);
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
          hint={currency !== "CAD" ? currency : undefined}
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
            <ul className="divide-border/70 divide-y">
              {contacts.map((c) => {
                const name = contactName(c);
                return (
                  <li
                    key={c.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5"
                  >
                    <Avatar className="size-9">
                      <AvatarFallback className="bg-brand-soft text-foreground text-xs font-semibold">
                        {initials(`${c.forename} ${c.surname}`)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-40 flex-1">
                      <div className="flex items-center gap-2 text-sm font-medium">
                        {name}
                        {c.isMain && <StatusBadge tone="info">Main</StatusBadge>}
                        {c.isRemittance && <StatusBadge tone="neutral">Remittances</StatusBadge>}
                        {c.getsPurchaseOrders && (
                          <StatusBadge tone="neutral">Purchase orders</StatusBadge>
                        )}
                        {c.getsQuoteRequests && (
                          <StatusBadge tone="neutral">Quote requests</StatusBadge>
                        )}
                        {c.contactCode && <Code>{c.contactCode}</Code>}
                      </div>
                      <div className="text-muted-foreground text-xs">{c.jobTitle || "—"}</div>
                    </div>
                    <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      {c.phone && (
                        <ContactLink href={`tel:${c.phone}`} icon={<PhoneIcon />}>
                          {c.phone}
                        </ContactLink>
                      )}
                      {c.mobile && (
                        <ContactLink href={`tel:${c.mobile}`} icon={<SmartphoneIcon />}>
                          {c.mobile}
                        </ContactLink>
                      )}
                      {c.fax && (
                        <span className="inline-flex items-center gap-1.5 [&_svg]:size-3.5">
                          <PrinterIcon />
                          <span className="tabular">{c.fax}</span>
                        </span>
                      )}
                      {c.email && (
                        <ContactLink href={`mailto:${c.email}`} icon={<MailIcon />}>
                          {c.email}
                        </ContactLink>
                      )}
                    </div>
                    {canEdit && <SupplierContactActions contact={c} />}
                  </li>
                );
              })}
            </ul>
          ),
        )
        .render()}
    </Panel>
  );
}

function ContactLink({
  href,
  icon,
  children,
}: {
  readonly href: string;
  readonly icon: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <a
      href={href}
      className="hover:text-foreground inline-flex items-center gap-1.5 transition-colors [&_svg]:size-3.5"
    >
      {icon}
      <span className="tabular">{children}</span>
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
      <AddressCards result={result} canEdit={canCall("updateSupplierAddress")} />
    </div>
  );
}

function AddressCards({
  result,
  canEdit,
}: {
  readonly result: Loaded<ReadonlyArray<SupplierAddress>>;
  readonly canEdit: boolean;
}) {
  return AsyncResult.builder(result)
    .onInitial(() => (
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-32 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
      </div>
    ))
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
        <div className="grid gap-4 sm:grid-cols-2">
          {addresses.map((a) => (
            <section
              key={a.id}
              className={cn("bg-card shadow-card rounded-xl p-5", !a.active && "opacity-60")}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="bg-muted text-muted-foreground flex size-6 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-semibold">
                    {a.number}
                  </span>
                  <span className="truncate text-sm font-semibold">{a.name || "Unnamed"}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {!a.active && <StatusBadge tone="neutral">Inactive</StatusBadge>}
                  {canEdit && <SupplierAddressActions address={a} />}
                </div>
              </div>
              <address className="text-muted-foreground mt-3 text-sm leading-relaxed not-italic">
                {[...a.addressLines, ...formatPlace(a)].map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </address>
              {a.phone && (
                <div className="text-muted-foreground mt-3 flex items-center gap-1.5 text-sm">
                  <PhoneIcon className="size-3.5" />
                  <span className="tabular">{a.phone}</span>
                </div>
              )}
            </section>
          ))}
        </div>
      ),
    )
    .render();
}

function DetailsPanel({ supplier }: { readonly supplier: Supplier }) {
  const address = [...supplier.addressLines, ...formatPlace(supplier)];
  return (
    <Panel title="Details">
      <dl className="divide-border/70 divide-y text-sm">
        <Detail label="Phone">
          {supplier.phone ? (
            <a href={`tel:${supplier.phone}`} className="hover:underline tabular">
              {supplier.phone}
            </a>
          ) : null}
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
              : ` (${formatMoney(supplier.boardSmallOrderPremium)} under it)`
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
