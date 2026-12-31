import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Code, CustomerLocationStockLine, ReferenceCode } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowRightLeftIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CustomerFilter } from "@/components/account-filter";
import { ConfirmDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { ListHead } from "@/components/data-table/frozen";
import { CheckboxFilter, FilterBar, SearchFilter } from "@/components/filters";
import { CustomerLink, PartLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { ListReportBar } from "@/components/report/list-report-bar";
import type { ReportColumn } from "@/components/report/report";
import { accountCode } from "@/components/report/stock-filters";
import { FinishedStockTabs } from "@/components/stock/finished-stock-tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { yesNo } from "@/lib/csv";
import { formatNumber, qty } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { wholeListAtom } from "@/lib/paged-list";
import { boolean, searchParams, string } from "@/lib/search-params";
import { locationCodesAtom, stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

const customerLocationSearch = searchParams({
  customer: string,
  areaFrom: string,
  areaTo: string,
  locFrom: string,
  locTo: string,
  sites: boolean,
});

export const Route = createFileRoute("/_staff/stock/customer-locations")({
  validateSearch: customerLocationSearch,
  component: CustomerLocationStockPage,
});

const transferAtom = RlOneClient.mutation("transferCustomerLocationStock");

/** What is typed in a row's "Transfer to" and quantity. */
interface Draft {
  readonly to: string;
  readonly quantity: string;
}

const rowKey = (l: CustomerLocationStockLine) => `${l.customerCode}:${l.partId}:${l.locationCode}`;

/** The customer that owns a customer location, from its attributes. */
const ownerOf = (location: ReferenceCode | undefined) =>
  typeof location?.attributes.customerCode === "string" ? location.attributes.customerCode : null;

function LocationCell({ line }: { readonly line: CustomerLocationStockLine }) {
  return (
    <span className="flex items-center gap-2">
      <Link
        to="/stock/pallets"
        search={{ part: line.partId, location: line.locationCode }}
        className="text-primary font-mono underline-offset-4 hover:underline"
      >
        {line.locationCode}
      </Link>
      {line.locationCustomerCode !== null && <Badge variant="secondary">At customer</Badge>}
    </span>
  );
}

const reportColumns: ReadonlyArray<Column<CustomerLocationStockLine>> = [
  {
    header: "Customer",
    cell: (l) => <CustomerLink code={l.customerCode}>{l.customerCode}</CustomerLink>,
    sort: (l) => l.customerCode,
  },
  { header: "Area", cell: (l) => l.areaCode ?? "—", sort: (l) => l.areaCode, priority: 3 },
  {
    header: "Part",
    cell: (l) => <PartLink partId={l.partId}>{l.partNo}</PartLink>,
    sort: (l) => l.partNo,
  },
  {
    header: "Description",
    cell: (l) => <OneLine fill>{l.description}</OneLine>,
    sort: (l) => l.description,
    className: "w-full",
  },
  {
    header: "Customer ref",
    cell: (l) => <OneLine>{l.customerRef}</OneLine>,
    sort: (l) => l.customerRef,
    priority: 2,
  },
  { header: "Location", cell: (l) => <LocationCell line={l} />, sort: (l) => l.locationCode },
  {
    header: "Pallets",
    cell: (l) => qty(l.pallets),
    numeric: true,
    sort: (l) => l.pallets,
    priority: 3,
  },
  { header: "Stock", cell: (l) => qty(l.physical), numeric: true, sort: (l) => l.physical },
  { header: "Allocated", cell: (l) => qty(l.allocated), numeric: true, sort: (l) => l.allocated },
  { header: "Free", cell: (l) => qty(l.free), numeric: true, sort: (l) => l.free },
];

/** A quantity on paper: right-aligned, with commas. The CSV has the plain number. */
const figure = { numeric: true, format: qty } as const;

/** The report as a CSV: the columns on screen as plain values, and the customer's name. */
const csvColumns: ReadonlyArray<ReportColumn<CustomerLocationStockLine>> = [
  { header: "Customer", value: (l) => l.customerCode },
  { header: "Customer name", value: (l) => l.customerName },
  { header: "Area", value: (l) => l.areaCode },
  { header: "Part", value: (l) => l.partNo },
  { header: "Description", value: (l) => l.description },
  { header: "Customer ref", value: (l) => l.customerRef },
  { header: "Location", value: (l) => l.locationCode },
  { header: "At customer", value: (l) => yesNo(l.locationCustomerCode !== null) },
  { header: "Pallets", value: (l) => l.pallets, ...figure },
  { header: "Stock", value: (l) => l.physical, ...figure },
  { header: "Allocated", value: (l) => l.allocated, ...figure },
  { header: "Free", value: (l) => l.free, ...figure },
];

/** "A to B", "from A" or "up to B": a From/To pair as the line over the report says it. */
const rangeText = (from: string | undefined, to: string | undefined) =>
  from && to ? `${from} to ${to}` : from ? `from ${from}` : `up to ${to}`;

/**
 * Customer Location Stock (`PCKp048`) and Transfer Customer Location Stock (`PCKt019`):
 * customers' finished stock per location, at RL and at the customers' own sites. With one
 * customer chosen, stock can be moved to another location. The report lists every row, a page
 * at a time, downloads as CSV and prints (the old report's CSV and PDF).
 */
function CustomerLocationStockPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const { canCall } = useAccess();

  const customerCode = accountCode(search.customer);
  // Every row that matches, a page at a time: the list has no cap.
  const atom = wholeListAtom(
    "pageCustomerLocationStock",
    {
      ...(customerCode ? { customerCode } : {}),
      ...(search.areaFrom ? { areaFrom: search.areaFrom } : {}),
      ...(search.areaTo ? { areaTo: search.areaTo } : {}),
      ...(search.locFrom ? { locationFrom: search.locFrom } : {}),
      ...(search.locTo ? { locationTo: search.locTo } : {}),
      ...(search.sites ? { customerLocationsOnly: true } : {}),
    },
    { reactivityKeys: [stockKey], rowKey },
  );
  // What the report was run for: printed over the table, where the filters do not print.
  const criteria = [
    customerCode ? `Customer ${customerCode}` : "Every customer",
    ...(search.areaFrom || search.areaTo
      ? [`Areas ${rangeText(search.areaFrom, search.areaTo)}`]
      : []),
    ...(search.locFrom || search.locTo
      ? [`Locations ${rangeText(search.locFrom, search.locTo)}`]
      : []),
    ...(search.sites ? ["Only at customers' sites"] : []),
  ];
  const canTransfer = canCall("transferCustomerLocationStock") && customerCode !== undefined;

  const upper = (value: string) => value.trim().toUpperCase() || undefined;

  return (
    <Page
      tabs={<FinishedStockTabs current="customers" />}
      title="Customer location inventory"
      description="Customers' finished stock at each location: in RL's own locations and at the customers' own sites."
      actions={
        <Link
          to="/stock/locations"
          search={{ view: "bin" }}
          className="text-primary text-sm underline-offset-4 hover:underline print:hidden"
        >
          Stock by warehouse bin
        </Link>
      }
    >
      <Section title="Stock by customer and location">
        <div className="space-y-4">
          {/* The filters do not print: the line over the table says what was asked for. */}
          <ListHead className="print:hidden">
            <FilterBar>
              <CustomerFilter
                value={search.customer}
                onChange={(customer) => setSearch({ customer })}
              />
              <SearchFilter
                label="From area"
                value={search.areaFrom ?? ""}
                placeholder="Sales area"
                className="grid w-full gap-1.5 sm:w-32"
                onChange={(next) => setSearch({ areaFrom: upper(next) })}
              />
              <SearchFilter
                label="To area"
                value={search.areaTo ?? ""}
                placeholder="Sales area"
                className="grid w-full gap-1.5 sm:w-32"
                onChange={(next) => setSearch({ areaTo: upper(next) })}
              />
              <SearchFilter
                label="From location"
                value={search.locFrom ?? ""}
                placeholder="Location"
                className="grid w-full gap-1.5 sm:w-32"
                onChange={(next) => setSearch({ locFrom: upper(next) })}
              />
              <SearchFilter
                label="To location"
                value={search.locTo ?? ""}
                placeholder="Location"
                className="grid w-full gap-1.5 sm:w-32"
                onChange={(next) => setSearch({ locTo: upper(next) })}
              />
              <CheckboxFilter
                label="Only at customers' sites"
                checked={search.sites === true}
                onChange={(sites) => setSearch({ sites: sites || undefined })}
              />
            </FilterBar>
          </ListHead>
          {canCall("transferCustomerLocationStock") && customerCode === undefined && (
            <p className="text-muted-foreground text-sm print:hidden">
              Choose a customer to move its stock to or from another location.
            </p>
          )}
          <QueryView atom={atom}>
            {(lines) => (
              <div className="space-y-3">
                <ListReportBar
                  atom={atom}
                  name="customer-location-inventory"
                  title="Customer location inventory"
                  rowKey={rowKey}
                  criteria={criteria}
                  rows={lines}
                  columns={csvColumns}
                />
                {canTransfer ? (
                  <ClientOnly
                    fallback={
                      <DataTable
                        rows={lines}
                        columns={reportColumns}
                        rowKey={rowKey}
                        empty="No stock matches."
                        printAll
                      />
                    }
                  >
                    <TransferTable lines={lines} customerCode={customerCode} />
                  </ClientOnly>
                ) : (
                  <DataTable
                    rows={lines}
                    columns={reportColumns}
                    rowKey={rowKey}
                    empty="No stock matches."
                    printAll
                  />
                )}
              </div>
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}

const NONE = "__none";

/** The report with a "Transfer to" and quantity on each row, and the Transfer button. */
function TransferTable({
  lines,
  customerCode,
}: {
  readonly lines: ReadonlyArray<CustomerLocationStockLine>;
  readonly customerCode: string;
}) {
  const locations = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []);
  const transfer = useAtomSet(transferAtom, { mode: "promiseExit" });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [confirming, setConfirming] = useState(false);
  // The lines being confirmed stay as listed until the dialog closes.
  useHoldLiveUpdates(confirming);

  // A row's stock can go to RL's own locations and this customer's sites.
  const targets = locations.filter((l) => {
    const owner = ownerOf(l);
    return l.active && (owner === null || owner === customerCode);
  });
  const set = (key: string, patch: Partial<Draft>) =>
    setDrafts((prev) => ({ ...prev, [key]: { to: "", quantity: "", ...prev[key], ...patch } }));

  const chosen = lines.flatMap((line) => {
    const draft = drafts[rowKey(line)];
    if (!draft || draft.to === "") return [];
    const quantity = draft.quantity.trim() === "" ? line.physical : Number(draft.quantity);
    return [{ line, to: draft.to, quantity }];
  });
  const invalid = chosen.find(
    (c) => !Number.isFinite(c.quantity) || c.quantity <= 0 || c.quantity > c.line.physical,
  );

  const columns: ReadonlyArray<Column<CustomerLocationStockLine>> = [
    ...reportColumns.filter((c) => c.header !== "Customer" && c.header !== "Area"),
    {
      header: "Transfer to",
      // Nothing to print: the report prints, the transfer being typed does not.
      className: "print:hidden",
      cell: (l) => {
        const key = rowKey(l);
        const value = drafts[key]?.to ?? "";
        return (
          <Select
            value={value === "" ? NONE : value}
            onValueChange={(next) => set(key, { to: next === NONE ? "" : next })}
          >
            <SelectTrigger
              className="w-44"
              aria-label={`Transfer ${l.partNo} from ${l.locationCode} to`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Leave here</SelectItem>
              {targets
                .filter((t) => t.code !== l.locationCode)
                .map((t) => (
                  <SelectItem key={t.code} value={t.code}>
                    {t.description ? `${t.code} · ${t.description}` : t.code}
                    {ownerOf(t) !== null ? " (customer site)" : ""}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        );
      },
    },
    {
      header: "Quantity",
      className: "print:hidden",
      cell: (l) => {
        const key = rowKey(l);
        return (
          <Input
            className="w-28 text-right"
            inputMode="decimal"
            placeholder={formatNumber(l.physical)}
            aria-label={`Quantity of ${l.partNo} to transfer from ${l.locationCode}`}
            disabled={(drafts[key]?.to ?? "") === ""}
            value={drafts[key]?.quantity ?? ""}
            onChange={(e) => set(key, { quantity: e.target.value })}
          />
        );
      },
    },
  ];

  return (
    <div className="space-y-3">
      <DataTable
        rows={lines}
        columns={columns}
        rowKey={rowKey}
        empty="This customer has no finished stock."
        printAll
      />
      {lines.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-3 print:hidden">
          <span className="text-muted-foreground text-sm">
            {invalid
              ? `${invalid.line.partNo} at ${invalid.line.locationCode}: enter a quantity up to ${formatNumber(invalid.line.physical)}.`
              : chosen.length === 0
                ? "Choose where to move stock; a blank quantity moves it all."
                : `${chosen.length} ${chosen.length === 1 ? "line" : "lines"} to transfer.`}
          </span>
          <Button
            disabled={chosen.length === 0 || invalid !== undefined}
            onClick={() => setConfirming(true)}
          >
            <ArrowRightLeftIcon />
            Transfer
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        destructive={false}
        title="Transfer stock?"
        description={
          <span className="grid gap-1">
            {chosen.map((c) => (
              <span key={rowKey(c.line)}>
                {formatNumber(c.quantity)} of {c.line.partNo} from {c.line.locationCode} to {c.to}
              </span>
            ))}
          </span>
        }
        confirmLabel="Transfer"
        onConfirm={async () => {
          const exit = await transfer({
            payload: {
              customerCode,
              lines: chosen.map((c) => ({
                partId: c.line.partId,
                fromLocationCode: c.line.locationCode as typeof Code.Type,
                toLocationCode: c.to as typeof Code.Type,
                quantity: c.quantity,
              })),
            },
            reactivityKeys: [stockKey],
          });
          if (exit._tag === "Success") {
            toast.success(
              `Transferred ${chosen.length} ${chosen.length === 1 ? "line" : "lines"} of stock`,
            );
            setDrafts({});
          }
          return exit;
        }}
      />
    </div>
  );
}
