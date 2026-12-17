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
import { type ReactNode, useState } from "react";
import { Code, EmptyMessage, Page, Panel, StatusBadge } from "@/components/app/page";
import { RecordFiles } from "@/components/app/record-files";
import { CommentsButton } from "@/components/comments/comments-button";
import { NewCrmTaskButton } from "@/components/crm/crm-task-dialogs";
import { AddContactDialog } from "@/components/customers/add-contact-dialog";
import {
  AccountTypeBadge,
  CashAccountBadge,
  CreditStatusBadge,
  creditStatusMeta,
  HouseAccountBadge,
} from "@/components/customers/customer-meta";
import { CustomerPrices } from "@/components/customers/customer-prices";
import { CustomerQuotes } from "@/components/customers/customer-quotes";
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
import { EditCustomerSheet } from "@/components/customers/edit-customer-sheet";
import { LogActivityDialog } from "@/components/customers/log-activity-dialog";
import {
  ConvertProspectDialog,
  OnboardingPanel,
  showOnboarding,
} from "@/components/customers/onboarding";
import { RepLabel } from "@/components/customers/rep-label";
import { StandingInstructionsPanel } from "@/components/customers/standing-instructions";
import { deliveryTermsText } from "@/components/delivery/delivery-terms";
import { HistoryButton } from "@/components/history/history-sheet";
import { StatusLinksPanel } from "@/components/status-links/status-links-panel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAccess } from "@/lib/access";
import {
  formatDate,
  formatInteger,
  formatMoney,
  formatMoneyCompact,
  formatMonthYear,
  formatPlace,
  initials,
  monthKey,
  todayIso,
} from "@/lib/format";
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

export const Route = createFileRoute("/_staff/customers/$code")({ component: CustomerPage });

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
  // The side panels need only the code: start their queries with the customer's.
  const { canCall } = useAccess();
  useAtomMount(queryIf(canCall("listSalesOrders"), () => customerOrdersAtom(code)));
  useAtomMount(queryIf(canCall("listInvoices"), () => customerInvoicesAtom(code)));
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
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <Skeleton className="h-[92px] rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
        <Skeleton className="h-96 rounded-xl" />
      </div>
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
  const [tab, setTab] = useState(seeOrders ? "orders" : "contacts");
  const count = (r: AsyncResult.AsyncResult<ReadonlyArray<unknown> | null, unknown>) =>
    AsyncResult.isSuccess(r) ? r.value?.length : undefined;
  const openTasks = AsyncResult.isSuccess(tasks)
    ? tasks.value.filter((t) => !t.completedAt).length
    : undefined;

  return (
    <>
      <RecordHeader customer={customer} actions={addContact} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="@container grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
          <Highlights orders={orders} invoices={invoices} openTasks={openTasks} />
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <AddressesPanel
              customer={customer}
              addresses={addresses}
              onShowAddresses={() => setTab("addresses")}
            />
            <StandingInstructionsPanel customer={customer} canEdit={canCall("updateCustomer")} />
          </div>
          <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-4">
            <div className="overflow-x-auto overflow-y-hidden border-b [scrollbar-width:none]">
              <TabsList variant="line" className="h-10 gap-1 p-0">
                {seeOrders && <RecordTab value="orders" label="Orders" count={count(orders)} />}
                {seeInvoices && (
                  <RecordTab value="invoices" label="Invoices" count={count(invoices)} />
                )}
                {seeQuotes && <RecordTab value="quotes" label="Quotes" count={count(quotes)} />}
                {seeSpecs && <RecordTab value="specs" label="Items" count={undefined} />}
                {seePrices && <RecordTab value="prices" label="Prices" count={undefined} />}
                <RecordTab value="contacts" label="Contacts" count={count(contacts)} />
                <RecordTab value="log" label="Contact log" count={count(activities)} />
                <RecordTab value="addresses" label="Delivery addresses" count={count(addresses)} />
                <RecordTab value="tasks" label="CRM tasks" count={openTasks} />
              </TabsList>
            </div>
            {seeOrders && (
              <TabsContent value="orders" className="min-w-0">
                <OrdersTab result={orders} />
              </TabsContent>
            )}
            {seeInvoices && (
              <TabsContent value="invoices" className="min-w-0">
                <InvoicesTab result={invoices} />
              </TabsContent>
            )}
            {seeQuotes && (
              <TabsContent value="quotes" className="min-w-0">
                <CustomerQuotes code={customer.code} />
              </TabsContent>
            )}
            {seeSpecs && (
              <TabsContent value="specs" className="min-w-0">
                <CustomerSpecs code={customer.code} />
              </TabsContent>
            )}
            {seePrices && (
              <TabsContent value="prices" className="min-w-0">
                <CustomerPrices code={customer.code} />
              </TabsContent>
            )}
            <TabsContent value="contacts" className="min-w-0">
              <ContactsTab result={contacts} addContact={addContact} />
            </TabsContent>
            <TabsContent value="log" className="min-w-0">
              <ContactLogTab result={activities} logActivity={logActivity} />
            </TabsContent>
            <TabsContent value="addresses" className="min-w-0">
              <AddressesTab
                result={addresses}
                customerCode={code}
                addAddress={addAddress}
                canEdit={canCall("updateDeliveryAddress")}
              />
            </TabsContent>
            <TabsContent value="tasks" className="min-w-0">
              <TasksTab result={tasks} newTask={newTask} />
            </TabsContent>
          </Tabs>
          <RecordFiles kind="customer" recordKey={customer.code} />
        </div>
        <aside className="grid gap-6 lg:sticky lg:top-20">
          {showOnboarding(customer) && <OnboardingPanel customer={customer} />}
          <DetailsPanel customer={customer} />
          <SalesPanel customer={customer} />
          <StatusLinksPanel scope={{ customerCode: customer.code }} />
          {customer.notes && <NotesPanel customer={customer} />}
        </aside>
      </div>
    </>
  );
}

function RecordTab({
  value,
  label,
  count,
}: {
  readonly value: string;
  readonly label: string;
  readonly count: number | undefined;
}) {
  return (
    <TabsTrigger
      value={value}
      className="flex-none px-2.5 group-data-[orientation=horizontal]/tabs:after:bottom-[-1px]"
    >
      {label}
      {count !== undefined && count > 0 && (
        <span className="bg-muted text-muted-foreground rounded-full px-1.5 text-[11px] font-medium tabular">
          {formatInteger(count)}
        </span>
      )}
    </TabsTrigger>
  );
}

function RecordHeader({
  customer,
  actions,
}: {
  readonly customer: Customer;
  readonly actions: ReactNode;
}) {
  const credit = creditStatusMeta[customer.creditStatus];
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
          <h1 className="text-foreground truncate text-2xl leading-tight font-semibold tracking-[-0.02em]">
            {customer.name}
          </h1>
          <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-[13px]">
            <Code className="bg-muted rounded px-1.5 py-0.5">{customer.code}</Code>
            <AccountTypeBadge type={customer.accountType} />
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <CreditStatusBadge status={customer.creditStatus} />
                </span>
              </TooltipTrigger>
              <TooltipContent>{credit.hint}</TooltipContent>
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
      <div className="flex shrink-0 items-center gap-2">
        {canCall("enterSalesOrder") && !customer.houseAccount && (
          <Button size="sm" variant="outline" className="h-8" asChild>
            <Link to="/orders/new" search={{ customer: customer.code }}>
              <ShoppingCartIcon />
              New order
            </Link>
          </Button>
        )}
        {actions}
        <HistoryButton kind="customer" recordKey={customer.code} title={customer.name} />
        <CommentsButton kind="customer" recordKey={customer.code} title={customer.name} />
        {canCall("updateCustomer") && <EditCustomerSheet customer={customer} />}
        {customer.accountType === "prospect" && canCall("convertProspect") && (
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
  const orderRows = AsyncResult.isSuccess(orders) ? orders.value : undefined;
  const invoiceRows = AsyncResult.isSuccess(invoices) ? invoices.value : undefined;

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
      ? formatMoneyCompact(openOrders.reduce((s, o) => s + (o.outstandingValue ?? 0), 0))
      : formatInteger(openOrders.length)
    : undefined;
  const invoices12 = invoiceRows?.filter((i) => i.status !== "void" && i.invoiceDate >= since);
  const invoiced12 = invoices12
    ? showMoney
      ? formatMoneyCompact(
          invoices12.reduce(
            (s, i) => s + (i.type === "credit_note" ? -(i.goodsTotal ?? 0) : (i.goodsTotal ?? 0)),
            0,
          ),
        )
      : formatInteger(invoices12.length)
    : undefined;
  const lastOrder = orderRows?.[0];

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
              ? `${openOrders.length} ${openOrders.length === 1 ? "order" : "orders"} to despatch`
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

/* -------------------------------------------------------------------------------------------- */
/* Sidebar                                                                                      */
/* -------------------------------------------------------------------------------------------- */

function Facts({ children }: { readonly children: ReactNode }) {
  return <dl className="divide-border/70 -my-1 divide-y">{children}</dl>;
}

function Fact({
  label,
  children,
  mono,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly mono?: boolean;
}) {
  const empty = children === "" || children === null || children === undefined;
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-baseline gap-3 py-2 text-[13px]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "min-w-0 break-words",
          empty ? "text-muted-foreground/60" : "text-foreground",
          mono && "font-mono text-xs",
        )}
      >
        {empty ? "—" : children}
      </dd>
    </div>
  );
}

function DetailsPanel({ customer: c }: { readonly customer: Customer }) {
  return (
    <Panel title="Details">
      <Facts>
        <Fact label="Phone">
          {c.phone ? (
            <a href={`tel:${c.phone}`} className="tabular hover:underline">
              {c.phone}
            </a>
          ) : null}
        </Fact>
        <Fact label="Email">
          {c.email ? (
            <a href={`mailto:${c.email}`} className="hover:underline">
              {c.email}
            </a>
          ) : null}
        </Fact>
        {c.fax && <Fact label="Fax">{c.fax}</Fact>}
        <Fact label="Rep">{c.repCode ? <RepLabel code={c.repCode} /> : null}</Fact>
        {c.salesCoordinatorCode && (
          <Fact label="Coordinator" mono>
            {c.salesCoordinatorCode}
          </Fact>
        )}
        <Fact label="Home or export">{c.homeOrExport === "export" ? "Export" : "Home"}</Fact>
        <Fact label="Cash account">{c.cashAccount ? "Yes" : "No"}</Fact>
        <Fact label="Delivery">{deliveryTermsText(c)}</Fact>
        {c.callAhead && (
          <Fact label="Call ahead">{c.callAheadNote || "Phone before arriving"}</Fact>
        )}
        <Fact label="Delivery charge">{c.applyDeliveryCharge ? "Applies" : "No"}</Fact>
        <Fact label="Payment terms">{c.paymentTerms}</Fact>
        <Fact label="Credit limit">
          {c.creditLimit > 0 ? (
            <span className="tabular">
              {formatMoney(c.creditLimit)}{" "}
              <span className="text-muted-foreground text-xs">{c.currencyCode}</span>
            </span>
          ) : null}
        </Fact>
        <Fact label="Tax code" mono>
          {c.taxCode ?? (
            <span className="text-warning-ink font-sans">Not set: invoices can't be issued</span>
          )}
        </Fact>
        <Fact label="Currency" mono>
          {c.currencyCode}
        </Fact>
        <Fact label="PO number">{c.poRequired ? "Required on every order" : "Optional"}</Fact>
        <Fact label="Tax number" mono>
          {c.taxNumber}
        </Fact>
        <Fact label="Invoices by email">{c.emailInvoices ? "Yes" : "No"}</Fact>
        <Fact label="Item letters" mono>
          {c.itemPrefix}
        </Fact>
        {c.altCode && (
          <Fact label="Alt. code" mono>
            {c.altCode}
          </Fact>
        )}
        {(c.areaCode || c.classificationCode || c.sectorCode || c.marketCode) && (
          <Fact label="Segment">
            {[c.areaCode, c.classificationCode, c.sectorCode, c.marketCode]
              .filter(Boolean)
              .join(" · ")}
          </Fact>
        )}
      </Facts>
    </Panel>
  );
}

/** Where the account stands with sales: dates worked out from the contact log, specs and orders. */
function SalesPanel({ customer: c }: { readonly customer: Customer }) {
  const sales = c.sales;
  return (
    <Panel title="Sales">
      <Facts>
        <Fact label="Last contact">
          {sales.noFurtherContact ? (
            <span className="text-muted-foreground">
              No further contact
              {sales.lapsedReasonCode && ` · ${sales.lapsedReasonCode}`}
            </span>
          ) : sales.lastContactOn ? (
            formatDate(sales.lastContactOn)
          ) : null}
        </Fact>
        <Fact label="Last quote">{sales.lastQuoteOn ? formatDate(sales.lastQuoteOn) : null}</Fact>
        <Fact label="Last order">{sales.lastOrderOn ? formatDate(sales.lastOrderOn) : null}</Fact>
        <Fact label="Potential / yr">
          {sales.potentialValue > 0 ? formatMoney(sales.potentialValue) : null}
        </Fact>
        {sales.lapsedReasonCode && !sales.noFurtherContact && (
          <Fact label="Lapsed" mono>
            {sales.lapsedReasonCode}
          </Fact>
        )}
      </Facts>
    </Panel>
  );
}

function NotesPanel({ customer: c }: { readonly customer: Customer }) {
  return (
    <Panel title="Account notes">
      <p className="text-[13px] leading-relaxed whitespace-pre-line">{c.notes}</p>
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
      {lines.map((line) => (
        <div key={line}>{line}</div>
      ))}
    </address>
  );
}
