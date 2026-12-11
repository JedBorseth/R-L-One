import type {
  PurchaseOrderSummary,
  Supplier,
  SupplierAddress,
  SupplierContact,
  SupplierMaterial,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { PurchaseOrderLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { date, dateTime, label, money, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/suppliers/$code")({ component: SupplierPage });

function SupplierPage() {
  const { code } = Route.useParams();
  const atom = RlOneClient.query("getSupplier", { code });

  return (
    <QueryView atom={atom}>
      {(supplier) => (
        <Page
          title={
            <span className="flex flex-wrap items-center gap-2">
              {supplier.name}
              <span className="text-muted-foreground font-mono text-base font-normal">
                {supplier.code}
              </span>
              {supplier.inactive && <StatusBadge status="inactive" />}
            </span>
          }
          description="Supplier Details (POPm004), with its contacts, addresses, purchase orders and board prices."
        >
          <Tabs defaultValue="account">
            <TabsList className="flex-wrap">
              <TabsTrigger value="account">Account</TabsTrigger>
              <TabsTrigger value="contacts">Contacts</TabsTrigger>
              <TabsTrigger value="addresses">Addresses</TabsTrigger>
              <TabsTrigger value="orders">Purchase orders</TabsTrigger>
              <TabsTrigger value="prices">Board prices</TabsTrigger>
            </TabsList>
            <TabsContent value="account" className="space-y-4">
              <AccountDetails supplier={supplier} />
            </TabsContent>
            <TabsContent value="contacts">
              <Contacts code={supplier.code} />
            </TabsContent>
            <TabsContent value="addresses">
              <Addresses code={supplier.code} />
            </TabsContent>
            <TabsContent value="orders">
              <PurchaseOrders code={supplier.code} />
            </TabsContent>
            <TabsContent value="prices">
              <BoardPrices code={supplier.code} />
            </TabsContent>
          </Tabs>
        </Page>
      )}
    </QueryView>
  );
}

function AccountDetails({ supplier: s }: { supplier: Supplier }) {
  return (
    <>
      <Section title="Account">
        <DetailList
          items={[
            ["Address", [...s.addressLines, s.postcode].filter(Boolean).join("\n") || "—"],
            ["Phone", text(s.phone)],
            ["Fax", text(s.fax)],
            ["Email", text(s.email)],
            ["PO email", text(s.poEmail)],
            ["Currency", s.currencyCode],
            ["Tax code", text(s.taxCode)],
            ["Outworker", s.isOutworker ? "Yes" : "No"],
            ["Added", dateTime(s.createdAt)],
          ]}
        />
      </Section>
      {s.notes && (
        <Section title="Notes">
          <p className="text-sm whitespace-pre-line">{s.notes}</p>
        </Section>
      )}
      <ReadOnlyNote />
    </>
  );
}

const contactColumns: ReadonlyArray<Column<SupplierContact>> = [
  {
    header: "Name",
    cell: (c) => [c.salutation, c.forename, c.surname].filter(Boolean).join(" "),
  },
  { header: "Job title", cell: (c) => text(c.jobTitle) },
  { header: "Phone", cell: (c) => text(c.phone) },
  { header: "Mobile", cell: (c) => text(c.mobile) },
  { header: "Email", cell: (c) => text(c.email) },
];

function Contacts({ code }: { code: string }) {
  const atom = RlOneClient.query("listSupplierContacts", { supplierCode: code });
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

const addressColumns: ReadonlyArray<Column<SupplierAddress>> = [
  { header: "No.", cell: (a) => a.number, numeric: true },
  { header: "Name", cell: (a) => text(a.name) },
  {
    header: "Address",
    cell: (a) => [...a.addressLines, a.postcode].filter(Boolean).join(", ") || "—",
  },
  { header: "Phone", cell: (a) => text(a.phone) },
  { header: "", cell: (a) => (a.active ? null : <StatusBadge status="inactive" />) },
];

function Addresses({ code }: { code: string }) {
  const atom = RlOneClient.query("listSupplierAddresses", {
    supplierCode: code,
    includeInactive: true,
  });
  return (
    <Section title="Order and collection addresses">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={addressColumns}
            rowKey={(a) => a.id}
            empty="No other addresses: orders go to the account address."
          />
        )}
      </QueryView>
    </Section>
  );
}

const orderColumns: ReadonlyArray<Column<PurchaseOrderSummary>> = [
  { header: "PO", cell: (p) => <PurchaseOrderLink poNo={p.poNo} /> },
  { header: "Type", cell: (p) => label(p.type) },
  { header: "Date", cell: (p) => date(p.orderDate) },
  { header: "Lines", cell: (p) => p.lineCount, numeric: true },
  { header: "Value", cell: (p) => money(p.totalValue), numeric: true },
  { header: "Currency", cell: (p) => p.currencyCode },
  { header: "Status", cell: (p) => <StatusBadge status={p.status} /> },
];

function PurchaseOrders({ code }: { code: string }) {
  const atom = RlOneClient.query("listPurchaseOrders", { supplierCode: code, limit: 200 });
  return (
    <Section title="Purchase orders">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={orderColumns}
            rowKey={(p) => p.poNo}
            limit={200}
            empty="No purchase orders."
          />
        )}
      </QueryView>
    </Section>
  );
}

const priceColumns: ReadonlyArray<Column<SupplierMaterial>> = [
  { header: "Grade", cell: (m) => m.grade },
  { header: "Supplier ref", cell: (m) => text(m.supplierRef) },
  { header: "Currency", cell: (m) => m.currencyCode },
  { header: "Transport", cell: (m) => money(m.transportCost), numeric: true },
  {
    header: "Price per MSF by ft² band",
    cell: (m) =>
      m.bands.length === 0
        ? "—"
        : m.bands
            .map((b) => `${qty(b.fromFt2)}–${qty(b.toFt2)}: ${money(b.pricePerMsf)}`)
            .join(" · "),
    className: "max-w-lg whitespace-normal text-xs",
  },
  { header: "", cell: (m) => (m.active ? null : <StatusBadge status="inactive" />) },
];

function BoardPrices({ code }: { code: string }) {
  const atom = RlOneClient.query("listSupplierMaterials", {
    supplierCode: code,
    includeInactive: true,
  });
  return (
    <Section title="Board prices" description="Grades this supplier sells, with area price bands.">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={priceColumns}
            rowKey={(m) => m.id}
            empty="No board grades from this supplier."
          />
        )}
      </QueryView>
    </Section>
  );
}
