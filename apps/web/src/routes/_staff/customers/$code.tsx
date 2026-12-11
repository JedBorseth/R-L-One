import type {
  Contact,
  CrmTask,
  Customer,
  CustomerActivity,
  CustomerCode,
  DeliveryAddress,
  InvoiceSummary,
  SalesOrderSummary,
  SpecSummary,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { InvoiceLink, OrderLink, SpecLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { date, dateTime, label, money, size, text } from "@/lib/format";
import { keys, RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/customers/$code")({ component: CustomerPage });

function CustomerPage() {
  const { code } = Route.useParams();
  const atom = RlOneClient.query(
    "getCustomer",
    { code: code as CustomerCode },
    { reactivityKeys: [keys.customers] },
  );

  return (
    <QueryView atom={atom}>
      {(customer) => (
        <Page
          title={
            <span className="flex flex-wrap items-center gap-2">
              {customer.name}
              <span className="text-muted-foreground font-mono text-base font-normal">
                {customer.code}
              </span>
              {customer.accountType === "prospect" && <StatusBadge status="prospect" />}
              <StatusBadge status={customer.creditStatus} />
              {customer.inactive && <StatusBadge status="inactive" />}
            </span>
          }
          description="Customer Details (SLPm010), with its contacts, addresses, CRM, specs, orders and invoices."
        >
          <Tabs defaultValue="account">
            <TabsList className="flex-wrap">
              <TabsTrigger value="account">Account</TabsTrigger>
              <TabsTrigger value="contacts">Contacts</TabsTrigger>
              <TabsTrigger value="log">Contact log</TabsTrigger>
              <TabsTrigger value="addresses">Delivery addresses</TabsTrigger>
              <TabsTrigger value="crm">CRM tasks</TabsTrigger>
              <TabsTrigger value="specs">Specs</TabsTrigger>
              <TabsTrigger value="orders">Orders</TabsTrigger>
              <TabsTrigger value="invoices">Invoices</TabsTrigger>
            </TabsList>
            <TabsContent value="account" className="space-y-4">
              <AccountDetails customer={customer} />
            </TabsContent>
            <TabsContent value="contacts">
              <Contacts code={customer.code} />
            </TabsContent>
            <TabsContent value="log">
              <ContactLog code={customer.code} />
            </TabsContent>
            <TabsContent value="addresses">
              <Addresses code={customer.code} />
            </TabsContent>
            <TabsContent value="crm">
              <CrmTasks code={customer.code} />
            </TabsContent>
            <TabsContent value="specs">
              <Specs code={customer.code} />
            </TabsContent>
            <TabsContent value="orders">
              <Orders code={customer.code} />
            </TabsContent>
            <TabsContent value="invoices">
              <Invoices code={customer.code} />
            </TabsContent>
          </Tabs>
        </Page>
      )}
    </QueryView>
  );
}

function AccountDetails({ customer: c }: { customer: Customer }) {
  const sales = c.sales;
  return (
    <>
      <Section title="Account">
        <DetailList
          items={[
            ["Address", addressText(c) || "—"],
            ["Phone", text(c.phone)],
            ["Email", text(c.email)],
            ["Rep", text(c.repCode)],
            ["Sales coordinator", text(c.salesCoordinatorCode)],
            ["Area", text(c.areaCode)],
            ["Classification", text(c.classificationCode)],
            ["Market", text(c.marketCode)],
            ["Sector", text(c.sectorCode)],
            ["Enquiry source", text(c.enquirySourceCode)],
            ["Alternate code", text(c.altCode)],
            ["Added", dateTime(c.createdAt)],
          ]}
        />
      </Section>
      <Section title="Credit and invoicing">
        <DetailList
          items={[
            ["Credit status", label(c.creditStatus)],
            ["Credit limit", money(c.creditLimit)],
            ["Payment terms", text(c.paymentTerms)],
            ["Currency", c.currencyCode],
            ["Tax code", text(c.taxCode)],
            ["Tax number", text(c.taxNumber)],
            ["Email invoices", c.emailInvoices ? "Yes" : "No"],
          ]}
        />
      </Section>
      <Section title="Delivery">
        <DetailList
          items={[
            ["Delivery code", text(c.deliveryCode)],
            ["Zone", text(c.zoneCode)],
            [
              "Restrictions",
              c.deliveryRestrictions.length ? c.deliveryRestrictions.map(label).join(", ") : "—",
            ],
            ["Instructions", text(c.deliveryInstructions)],
          ]}
        />
      </Section>
      <Section
        title="Sales status"
        description="Last contact, quote and order dates come from the contact log, specs and orders."
      >
        <DetailList
          items={[
            ["Last contact", date(sales.lastContactOn)],
            ["Last quote", date(sales.lastQuoteOn)],
            ["Last order", date(sales.lastOrderOn)],
            ["No further contact", sales.noFurtherContact ? "Yes" : "No"],
            ["Lapsed reason", text(sales.lapsedReasonCode)],
          ]}
        />
      </Section>
      {c.notes && (
        <Section title="Notes">
          <p className="text-sm whitespace-pre-line">{c.notes}</p>
        </Section>
      )}
      <ReadOnlyNote />
    </>
  );
}

/** Address lines, then "city REGION postcode", then the country when not Canada. */
const addressText = (a: {
  addressLines: ReadonlyArray<string>;
  city: string;
  region: string;
  postcode: string;
  country: string;
}) =>
  [
    ...a.addressLines,
    [a.city, a.region, a.postcode].filter(Boolean).join(" "),
    a.country === "CA" ? "" : a.country,
  ]
    .filter(Boolean)
    .join("\n");

const activityColumns: ReadonlyArray<Column<CustomerActivity>> = [
  { header: "Date", cell: (a) => date(a.occurredOn) },
  { header: "Contact", cell: (a) => text(a.contactName) },
  { header: "Outcome", cell: (a) => text(a.outcomeCode) },
  { header: "Notes", cell: (a) => text(a.notes), className: "max-w-md whitespace-pre-line" },
  { header: "Logged by", cell: (a) => text(a.loggedBy) },
];

function ContactLog({ code }: { code: CustomerCode }) {
  const atom = RlOneClient.query("listCustomerActivities", { customerCode: code });
  return (
    <Section title="Contact log" description="Calls and visits, newest first.">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={activityColumns}
            rowKey={(a) => a.id}
            empty="No contacts logged."
          />
        )}
      </QueryView>
    </Section>
  );
}

const contactColumns: ReadonlyArray<Column<Contact>> = [
  {
    header: "Name",
    cell: (c) => [c.salutation, c.forename, c.surname].filter(Boolean).join(" "),
  },
  { header: "Job title", cell: (c) => text(c.jobTitle) },
  { header: "Phone", cell: (c) => text(c.phone) },
  { header: "Mobile", cell: (c) => text(c.mobile) },
  { header: "Email", cell: (c) => text(c.email) },
  { header: "Mailshots", cell: (c) => (c.excludeFromMailshots ? "Excluded" : "Yes") },
];

function Contacts({ code }: { code: CustomerCode }) {
  const atom = RlOneClient.query("listContacts", { customerCode: code });
  return (
    <Section title="Contacts">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={contactColumns}
            rowKey={(c) => c.id}
            empty="No contacts."
          />
        )}
      </QueryView>
    </Section>
  );
}

const addressColumns: ReadonlyArray<Column<DeliveryAddress>> = [
  { header: "No.", cell: (a) => a.number, numeric: true },
  { header: "Name", cell: (a) => text(a.name) },
  {
    header: "Address",
    cell: (a) => addressText(a).replaceAll("\n", ", ") || "—",
  },
  { header: "Tax code", cell: (a) => text(a.taxCode) },
  { header: "Phone", cell: (a) => text(a.phone) },
  { header: "Delivery code", cell: (a) => text(a.deliveryCode) },
  { header: "Zone", cell: (a) => text(a.zoneCode) },
  { header: "Default", cell: (a) => (a.isDefault ? "Yes" : "") },
];

function Addresses({ code }: { code: CustomerCode }) {
  const atom = RlOneClient.query("listDeliveryAddresses", { customerCode: code });
  return (
    <Section title="Delivery addresses">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={addressColumns}
            rowKey={(a) => a.id}
            empty="No delivery addresses: goods go to the account address."
          />
        )}
      </QueryView>
    </Section>
  );
}

const crmColumns: ReadonlyArray<Column<CrmTask>> = [
  { header: "Due", cell: (t) => date(t.dueOn) },
  { header: "Type", cell: (t) => t.taskTypeCode },
  { header: "Spec", cell: (t) => (t.specNo ? <SpecLink specNo={t.specNo} /> : "—") },
  { header: "Assigned to", cell: (t) => text(t.assignedTo) },
  { header: "Notes", cell: (t) => text(t.notes), className: "max-w-sm whitespace-normal" },
  {
    header: "Status",
    cell: (t) => <StatusBadge status={t.completedAt ? "completed" : "open"} />,
  },
];

function CrmTasks({ code }: { code: CustomerCode }) {
  const atom = RlOneClient.query("listCrmTasks", { customerCode: code, status: "all" });
  return (
    <Section title="CRM tasks">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable rows={rows} columns={crmColumns} rowKey={(t) => t.id} empty="No CRM tasks." />
        )}
      </QueryView>
    </Section>
  );
}

const specColumns: ReadonlyArray<Column<SpecSummary>> = [
  { header: "Spec", cell: (s) => <SpecLink specNo={s.specNo} /> },
  { header: "Customer ref", cell: (s) => text(s.customerRef) },
  { header: "Description", cell: (s) => text(s.description) },
  { header: "Style", cell: (s) => text(s.styleNo) },
  { header: "Size (L × W × D)", cell: (s) => size(s.length16ths, s.width16ths, s.depth16ths) },
  { header: "Grade", cell: (s) => text(s.grade) },
  { header: "Status", cell: (s) => <StatusBadge status={s.status} /> },
];

function Specs({ code }: { code: CustomerCode }) {
  const atom = RlOneClient.query("listSpecs", { customerCode: code, limit: 200 });
  return (
    <Section title="Specifications">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={specColumns}
            rowKey={(s) => s.specNo}
            limit={200}
            empty="No specifications."
          />
        )}
      </QueryView>
    </Section>
  );
}

const orderColumns: ReadonlyArray<Column<SalesOrderSummary>> = [
  { header: "Order", cell: (o) => <OrderLink orderNo={o.orderNo} /> },
  { header: "Date", cell: (o) => date(o.orderDate) },
  { header: "Customer PO", cell: (o) => text(o.customerPo) },
  { header: "Lines", cell: (o) => o.lineCount, numeric: true },
  { header: "Value", cell: (o) => money(o.orderValue), numeric: true },
  { header: "Outstanding", cell: (o) => money(o.outstandingValue), numeric: true },
  { header: "Next due", cell: (o) => date(o.nextDueOn) },
  { header: "Status", cell: (o) => <StatusBadge status={o.status} /> },
];

function Orders({ code }: { code: CustomerCode }) {
  const atom = RlOneClient.query("listSalesOrders", { customerCode: code, limit: 200 });
  return (
    <Section title="Sales orders">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={orderColumns}
            rowKey={(o) => o.orderNo}
            limit={200}
            empty="No orders."
          />
        )}
      </QueryView>
    </Section>
  );
}

const invoiceColumns: ReadonlyArray<Column<InvoiceSummary>> = [
  { header: "Number", cell: (i) => <InvoiceLink invoiceNo={i.invoiceNo} /> },
  { header: "Type", cell: (i) => label(i.type) },
  { header: "Date", cell: (i) => date(i.invoiceDate) },
  { header: "Customer PO", cell: (i) => text(i.customerPo) },
  { header: "Goods", cell: (i) => money(i.goodsTotal), numeric: true },
  { header: "Tax", cell: (i) => money(i.taxTotal), numeric: true },
  { header: "Total", cell: (i) => money(i.total), numeric: true },
  { header: "Status", cell: (i) => <StatusBadge status={i.status} /> },
];

function Invoices({ code }: { code: CustomerCode }) {
  const atom = RlOneClient.query("listInvoices", { customerCode: code, limit: 200 });
  return (
    <Section title="Invoices and credit notes" description="Customer sales history (SOPe011).">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={invoiceColumns}
            rowKey={(i) => i.invoiceNo}
            limit={200}
            empty="No invoices."
          />
        )}
      </QueryView>
    </Section>
  );
}
