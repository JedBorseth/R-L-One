import { useAtomMount, useAtomValue } from "@effect/atom-react";
import {
  type Customer,
  CustomerCode,
  type DeliveryAddress,
  type InvoiceSummary,
  type SalesOrderSummary,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { ArrowLeftIcon, CircleAlertIcon, SearchXIcon, ShoppingCartIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Code, EmptyMessage, Page, Panel, StatusBadge } from "@/components/app/page";
import { RecordNav } from "@/components/app/record-nav";
import { type RecordTab, RecordTabs, useOpenRecordTab } from "@/components/app/record-tabs";
import { ComplaintsSection } from "@/components/complaints/complaints";
import { NewCrmTaskButton } from "@/components/crm/crm-task-dialogs";
import { AddContactDialog } from "@/components/customers/add-contact-dialog";
import { ChangeCodeDialog } from "@/components/customers/change-code-dialog";
import { CustomerDetails } from "@/components/customers/customer-details";
import {
  AccountTypeBadge,
  CashAccountBadge,
  CreditStatusBadge,
  creditStatusHint,
  HouseAccountBadge,
  PipelineStageBadge,
} from "@/components/customers/customer-meta";
import { CustomerPrices } from "@/components/customers/customer-prices";
import { CustomerQuotes } from "@/components/customers/customer-quotes";
import { CustomerSamples } from "@/components/customers/customer-samples";
import { CustomerSpecs } from "@/components/customers/customer-specs";
import {
  AddressesTab,
  ContactLogTab,
  ContactsTab,
  InvoicesTab,
  OrdersTab,
  orderValueByMonth,
  TasksTab,
} from "@/components/customers/customer-tabs";
import { DeliveryAddressDialog } from "@/components/customers/delivery-address-dialog";
import { EditCustomerDialog } from "@/components/customers/edit-customer-dialog";
import { LogActivityDialog } from "@/components/customers/log-activity-dialog";
import { MergeCustomerDialog, MergedNotice } from "@/components/customers/merge-customer-dialog";
import { ConvertProspectDialog } from "@/components/customers/onboarding";
import { StandingInstructionsPanel } from "@/components/customers/standing-instructions";
import { TaxProblemNote } from "@/components/customers/tax-warning";
import { MapLink } from "@/components/map-link";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAccess } from "@/lib/access";
import {
  formatDate,
  formatInteger,
  formatMoneyCompact,
  formatMonthYear,
  formatPlace,
  IN_CAD_NOTE,
  inCad,
  initials,
  monthKey,
  todayIso,
} from "@/lib/format";
import { DashboardBackLink } from "@/lib/from-dashboard";
import { everyRow } from "@/lib/paged-list";
import { recordTab, searchParams } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import {
  allDeliveryAddressesAtom,
  contactsAtom,
  customerActivitiesAtom,
  customerAtom,
  customerInvoicesAtom,
  customerOrdersAtom,
  customerTasksAtom,
} from "@/rpc/customers";
import { customerQuotesQuery } from "@/rpc/quote-workflow";

export const Route = createFileRoute("/_staff/customers/$code")({
  validateSearch: searchParams(recordTab),
  component: CustomerPage,
});

const isCustomerCode = Schema.is(CustomerCode);

function CustomerPage() {
  const { code } = Route.useParams();
  const normalized = code.toUpperCase();
  return (
    <Page>
      {isCustomerCode(normalized) ? (
        <ClientOnly fallback={<RecordSkeleton />}>
          <CustomerRecord code={normalized} />
        </ClientOnly>
      ) : (
        <NotFound code={code} />
      )}
    </Page>
  );
}

function NotFound({ code }: { readonly code: string }) {
  return (
    <Panel>
      <EmptyMessage
        icon={SearchXIcon}
        title={`No customer “${code}”`}
        description="It may have been mistyped."
        action={
          <Button asChild variant="outline" size="sm">
            <Link to="/customers">
              <ArrowLeftIcon />
              All customers
            </Link>
          </Button>
        }
      />
    </Panel>
  );
}

function CustomerRecord({ code }: { readonly code: CustomerCode }) {
  const result = useAtomValue(customerAtom(code));
  // The figures, tabs and their counts need only the code: start their queries with the customer's.
  const { canCall } = useAccess();
  useAtomMount(queryIf(canCall("pageSalesOrders"), () => customerOrdersAtom(code)));
  useAtomMount(queryIf(canCall("pageInvoices"), () => customerInvoicesAtom(code)));
  useAtomMount(contactsAtom(code));
  useAtomMount(allDeliveryAddressesAtom(code));
  useAtomMount(customerTasksAtom(code));
  useAtomMount(customerActivitiesAtom(code));
  return AsyncResult.builder(result)
    .onInitial(() => <RecordSkeleton />)
    .onErrorTag("CustomerNotFound", () => <NotFound code={code} />)
    .onFailure(() => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load this customer"
          description="The server didn't answer. Reload the page to try again."
        />
      </Panel>
    ))
    .onSuccess((customer) => <CustomerView customer={customer} />)
    .render();
}

function RecordSkeleton() {
  return (
    <div className="grid gap-6" role="status" aria-busy="true" aria-label="Loading">
      <div className="flex items-center gap-4">
        <Skeleton className="size-12 rounded-xl" />
        <div className="space-y-2">
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-4 w-40" />
        </div>
      </div>
      <Skeleton className="h-[92px] rounded-xl" />
      <Skeleton className="h-96 rounded-xl" />
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* The record                                                                                   */
/* -------------------------------------------------------------------------------------------- */

function CustomerView({ customer }: { readonly customer: Customer }) {
  const code = customer.code;
  const { canCall } = useAccess();
  // Orders, invoices, specs and prices belong to other areas: their tabs show only to
  // users who may read them.
  const seeOrders = canCall("listSalesOrders");
  const seeInvoices = canCall("listInvoices");
  const seeSpecs = canCall("listSpecs");
  const seeSamples = canCall("pageSpecSamples");
  const seePrices = canCall("listCustomerPrices");
  const seeQuotes = canCall("listQuotes");
  const quotes = useAtomValue(queryIf(seeQuotes, () => customerQuotesQuery(code)));
  const orders = useAtomValue(queryIf(seeOrders, () => customerOrdersAtom(code)));
  const invoices = useAtomValue(queryIf(seeInvoices, () => customerInvoicesAtom(code)));
  const contacts = useAtomValue(contactsAtom(code));
  const addresses = useAtomValue(allDeliveryAddressesAtom(code));
  const tasks = useAtomValue(customerTasksAtom(code));
  const activities = useAtomValue(customerActivitiesAtom(code));

  const addContact = canCall("createContact") ? (
    <AddContactDialog customerCode={code} customerName={customer.name} />
  ) : null;
  const logActivity = canCall("logCustomerActivity") ? (
    <LogActivityDialog customerCode={code} customerName={customer.name} />
  ) : null;
  const addAddress = canCall("createDeliveryAddress") ? (
    <DeliveryAddressDialog customerCode={code} />
  ) : null;
  const newTask = canCall("createCrmTask") ? (
    <NewCrmTaskButton customer={{ code, name: customer.name }} />
  ) : null;
  const openTab = useOpenRecordTab();
  const count = (r: AsyncResult.AsyncResult<ReadonlyArray<unknown> | null, unknown>) =>
    AsyncResult.isSuccess(r) ? r.value?.length : undefined;
  const openTasks = AsyncResult.isSuccess(tasks)
    ? tasks.value.filter((t) => !t.completedAt).length
    : undefined;

  const lists: ReadonlyArray<RecordTab> = [
    ...(seeOrders
      ? [
          {
            value: "orders",
            label: "Orders",
            count: count(orders),
            content: <OrdersTab result={orders} />,
          },
        ]
      : []),
    ...(seeInvoices
      ? [
          {
            value: "invoices",
            label: "Invoices",
            count: count(invoices),
            content: <InvoicesTab result={invoices} />,
          },
        ]
      : []),
    ...(seeQuotes
      ? [
          {
            value: "quotes",
            label: "Quotes",
            count: count(quotes),
            content: <CustomerQuotes code={code} />,
          },
        ]
      : []),
    ...(seeSpecs
      ? [{ value: "specs", label: "Items", content: <CustomerSpecs code={code} /> }]
      : []),
    ...(seeSamples
      ? [{ value: "samples", label: "Samples", content: <CustomerSamples code={code} /> }]
      : []),
    ...(seePrices
      ? [{ value: "prices", label: "Prices", content: <CustomerPrices code={code} /> }]
      : []),
    ...(canCall("pageComplaints")
      ? [
          {
            value: "complaints",
            label: "Complaints",
            content: (
              <ComplaintsSection
                filter={{ customerCode: code }}
                about={{ customerCode: code, customerName: customer.name }}
                always
              />
            ),
          },
        ]
      : []),
    {
      value: "contacts",
      label: "Contacts",
      count: count(contacts),
      content: <ContactsTab result={contacts} addContact={addContact} />,
    },
    {
      value: "log",
      label: "Contact log",
      count: count(activities),
      content: <ContactLogTab result={activities} logActivity={logActivity} />,
    },
    {
      value: "addresses",
      label: "Delivery addresses",
      count: count(addresses),
      content: (
        <AddressesTab
          result={addresses}
          customerCode={code}
          addAddress={addAddress}
          canEdit={canCall("updateDeliveryAddress")}
        />
      ),
    },
    {
      value: "tasks",
      label: "CRM tasks",
      count: openTasks,
      content: <TasksTab result={tasks} newTask={newTask} />,
    },
  ];

  // Details comes second, whichever lists the user may see.
  const [firstList, ...otherLists] = lists;
  const tabs: ReadonlyArray<RecordTab> = [
    ...(firstList ? [firstList] : []),
    { value: "details", label: "Details", content: <CustomerDetails customer={customer} /> },
    ...otherLists,
  ];

  return (
    <>
      <RecordHeader customer={customer} actions={addContact} />
      <MergedNotice customer={customer} />
      {customer.accountType !== "prospect" && customer.mergedInto === null && (
        <TaxProblemNote customerCode={customer.code} address={null} on="customer" />
      )}
      <div className="@container grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
        <Highlights orders={orders} invoices={invoices} openTasks={openTasks} />
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <AddressesPanel
            customer={customer}
            addresses={addresses}
            onShowAddresses={() => openTab("addresses")}
          />
          <StandingInstructionsPanel customer={customer} canEdit={canCall("updateCustomer")} />
        </div>
        <RecordTabs
          kind="customer"
          recordKey={customer.code}
          tabs={tabs}
          notes={{
            count: customer.notes.trim() ? 1 : 0,
            content: <NotesPanel customer={customer} />,
          }}
        />
      </div>
    </>
  );
}

function RecordHeader({
  customer,
  actions,
}: {
  readonly customer: Customer;
  readonly actions: ReactNode;
}) {
  // A merged account is kept to look back at: nothing more is entered on it.
  const merged = customer.mergedInto !== null;
  const { canCall } = useAccess();
  return (
    <header className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 items-center gap-4">
        <div
          aria-hidden
          className="bg-brand-soft text-foreground flex size-12 shrink-0 items-center justify-center rounded-xl text-base font-semibold tracking-tight"
        >
          {initials(customer.name)}
        </div>
        <div className="min-w-0 space-y-1.5">
          <DashboardBackLink />
          <h1 className="text-foreground truncate text-2xl leading-tight font-semibold tracking-[-0.02em]">
            {customer.name}
          </h1>
          <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-[13px]">
            <Code className="bg-muted rounded px-1.5 py-0.5">{customer.code}</Code>
            {canCall("renameCustomer") && !merged && <ChangeCodeDialog customer={customer} />}
            <AccountTypeBadge type={customer.accountType} />
            {customer.pipelineStage && <PipelineStageBadge stage={customer.pipelineStage} />}
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <CreditStatusBadge status={customer.creditStatus} />
                </span>
              </TooltipTrigger>
              <TooltipContent>{creditStatusHint(customer)}</TooltipContent>
            </Tooltip>
            {customer.cashAccount && <CashAccountBadge />}
            {customer.houseAccount && <HouseAccountBadge />}
            {customer.homeOrExport === "export" && <StatusBadge tone="info">Export</StatusBadge>}
            {customer.inactive && <StatusBadge tone="neutral">Inactive</StatusBadge>}
            <span className="hidden sm:inline">·</span>
            <span>Since {formatMonthYear(localIso(customer.createdAt))}</span>
          </div>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <RecordNav list="pageCustomers" current={customer.code} />
        {canCall("enterSalesOrder") && !customer.houseAccount && !merged && (
          <Button size="sm" variant="outline" className="h-8" asChild>
            <Link to="/orders/new" search={{ customer: customer.code }}>
              <ShoppingCartIcon />
              New order
            </Link>
          </Button>
        )}
        {!merged && actions}
        {canCall("mergeCustomers") && !customer.houseAccount && !merged && (
          <MergeCustomerDialog customer={customer} />
        )}
        {canCall("updateCustomer") && !merged && <EditCustomerDialog customer={customer} />}
        {customer.accountType === "prospect" && canCall("convertProspect") && !merged && (
          <ConvertProspectDialog customer={customer} />
        )}
      </div>
    </header>
  );
}

const localIso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/* -------------------------------------------------------------------------------------------- */
/* Highlights strip                                                                             */
/* -------------------------------------------------------------------------------------------- */

/**
 * Order and invoice figures; a list is `null` when the user may not read it, and money shows
 * only with `prices.view`. Without it, the tiles count orders and invoices instead.
 */
function Highlights({
  orders,
  invoices,
  openTasks,
}: {
  readonly orders: AsyncResult.AsyncResult<ReadonlyArray<SalesOrderSummary> | null, unknown>;
  readonly invoices: AsyncResult.AsyncResult<ReadonlyArray<InvoiceSummary> | null, unknown>;
  readonly openTasks: number | undefined;
}) {
  const showMoney = useAccess().can("prices.view");
  // The figures add up every order and invoice: they wait for the last page.
  const orderRows = everyRow(orders);
  const invoiceRows = everyRow(invoices);

  const since = `${monthKey(todayIso(), -11)}-01`;
  const ordered12 = orderRows
    ? showMoney
      ? formatMoneyCompact(orderValueByMonth(orderRows).reduce((s, m) => s + m.value, 0))
      : formatInteger(
          orderRows.filter((o) => o.status !== "cancelled" && o.orderDate >= since).length,
        )
    : undefined;
  const openOrders = orderRows?.filter((o) => o.status === "open");
  const outstanding = openOrders
    ? showMoney
      ? formatMoneyCompact(openOrders.reduce((s, o) => s + inCad(o.outstandingValue, o), 0))
      : formatInteger(openOrders.length)
    : undefined;
  // Issued and posted, as the Invoices page counts them: one not issued yet is not billed.
  const invoices12 = invoiceRows?.filter(
    (i) => (i.status === "issued" || i.status === "posted") && i.invoiceDate >= since,
  );
  const invoiced12 = invoices12
    ? showMoney
      ? formatMoneyCompact(
          invoices12.reduce(
            (s, i) => s + (i.type === "credit_note" ? -1 : 1) * inCad(i.goodsTotal, i),
            0,
          ),
        )
      : formatInteger(invoices12.length)
    : undefined;
  const lastOrder = orderRows?.[0];
  // US dollar orders and invoices are added up in C$: say so where there are any.
  const inCadNote =
    showMoney &&
    [...(orderRows ?? []), ...(invoiceRows ?? [])].some((r) => r.currencyCode !== "CAD");

  return (
    <section className="bg-card shadow-card grid grid-cols-2 overflow-hidden rounded-xl @2xl:grid-cols-4">
      {orderRows !== null && (
        <Highlight
          label={showMoney ? "Ordered, 12 months" : "Orders, 12 months"}
          value={ordered12}
          sub={lastOrder ? `Last order ${formatDate(lastOrder.orderDate)}` : "No orders yet"}
        />
      )}
      {orderRows !== null && (
        <Highlight
          label="Open orders"
          value={outstanding}
          sub={
            openOrders
              ? `${openOrders.length} ${openOrders.length === 1 ? "order" : "orders"} to ship`
              : undefined
          }
        />
      )}
      {invoiceRows !== null && (
        <Highlight
          label={showMoney ? "Invoiced, 12 months" : "Invoices, 12 months"}
          value={invoiced12}
          sub={showMoney ? "Goods, net of credits" : "Invoices and credit notes"}
        />
      )}
      <Highlight
        label="Open CRM tasks"
        value={openTasks === undefined ? undefined : formatInteger(openTasks)}
        sub={openTasks ? "Follow-ups waiting" : "Nothing to follow up"}
      />
      {inCadNote && (
        <p className="text-muted-foreground col-span-full border-t px-4 py-2 text-xs">
          {IN_CAD_NOTE}
        </p>
      )}
    </section>
  );
}

function Highlight({
  label,
  value,
  sub,
}: {
  readonly label: string;
  readonly value: string | undefined;
  readonly sub: string | undefined;
}) {
  return (
    <div className="border-border/70 flex flex-col gap-1.5 border-r border-b p-4 last:border-r-0 @2xl:border-b-0 [&:nth-child(2)]:border-r-0 @2xl:[&:nth-child(2)]:border-r [&:nth-child(n+3)]:border-b-0">
      <div className="text-muted-foreground text-xs font-medium">{label}</div>
      {value === undefined ? (
        <Skeleton className="h-6 w-20" />
      ) : (
        <div className="text-xl leading-none font-semibold tracking-[-0.02em] tabular">{value}</div>
      )}
      <div className="text-muted-foreground truncate text-xs">{sub ?? " "}</div>
    </div>
  );
}

function NotesPanel({ customer: c }: { readonly customer: Customer }) {
  return (
    <Panel title="Account notes">
      {c.notes.trim() ? (
        <p className="text-[13px] leading-relaxed whitespace-pre-line">{c.notes}</p>
      ) : (
        <p className="text-muted-foreground text-sm">No notes on this account.</p>
      )}
    </Panel>
  );
}

/**
 * Bill-to and default ship-to side by side. Goods go to the default delivery address when
 * there is one (what order entry, quote printouts and conversion pick), else to the billing
 * address.
 */
function AddressesPanel({
  customer: c,
  addresses,
  onShowAddresses,
}: {
  readonly customer: Customer;
  readonly addresses: AsyncResult.AsyncResult<ReadonlyArray<DeliveryAddress>, unknown>;
  readonly onShowAddresses: () => void;
}) {
  const billing = [...c.addressLines.filter((l) => l.trim()), ...formatPlace(c)];
  const list = AsyncResult.isSuccess(addresses) ? addresses.value : undefined;
  const shipTo = list?.find((a) => a.isDefault && a.active);
  const others = list?.filter((a) => a.active && a !== shipTo).length ?? 0;
  return (
    <Panel
      title="Addresses"
      action={
        <Button variant="ghost" size="sm" className="-my-1 h-7" onClick={onShowAddresses}>
          Delivery addresses
          {others > 0 && (
            <span className="text-muted-foreground text-xs tabular">+{formatInteger(others)}</span>
          )}
        </Button>
      }
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <section aria-label="Bill to">
          <AddressHeading title="Bill to" hint="Invoices and quotes" />
          <AddressLinesOrNone lines={billing} />
        </section>
        <section aria-label="Default ship to">
          <AddressHeading title="Default ship to" hint="New orders, quotes and freight" />
          {list === undefined ? (
            <Skeleton className="h-12 w-40" />
          ) : shipTo ? (
            <>
              <div className="text-[13px] font-medium">
                {shipTo.name || `Address ${shipTo.number}`}
              </div>
              <AddressLinesOrNone
                lines={[...shipTo.addressLines.filter((l) => l.trim()), ...formatPlace(shipTo)]}
              />
            </>
          ) : (
            <>
              <div className="text-[13px] font-medium">Same as billing address</div>
              <AddressLinesOrNone lines={billing} muted />
            </>
          )}
        </section>
      </div>
    </Panel>
  );
}

function AddressHeading({ title, hint }: { readonly title: string; readonly hint: string }) {
  return (
    <div className="mb-1.5">
      <h3 className="text-xs font-semibold tracking-wide uppercase">{title}</h3>
      <p className="text-muted-foreground text-xs">{hint}</p>
    </div>
  );
}

function AddressLinesOrNone({
  lines,
  muted,
}: {
  readonly lines: ReadonlyArray<string>;
  readonly muted?: boolean;
}) {
  if (lines.length === 0) {
    return <p className="text-muted-foreground/70 text-[13px]">No address on file</p>;
  }
  return (
    <address
      className={cn("text-[13px] not-italic leading-relaxed", muted && "text-muted-foreground")}
    >
      <MapLink lines={lines}>
        {lines.map((line) => (
          <div key={line}>{line}</div>
        ))}
      </MapLink>
    </address>
  );
}
