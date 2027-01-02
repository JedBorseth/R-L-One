import type { IsoDate, VoidInvoice } from "@rl-one/domain";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { signedValue, typeMeta } from "@/components/invoices/invoice-meta";
import { CustomerLink, InvoiceLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cents } from "@/lib/csv";
import { dateTime, dateTimeForCsv, formatDate, todayIso } from "@/lib/format";
import { voidInvoicesAtom } from "@/rpc/finance";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const columns: ReadonlyArray<Column<VoidInvoice>> = [
  {
    header: "No.",
    cell: (row) => <InvoiceLink invoiceNo={row.invoiceNo} />,
    sort: (row) => row.invoiceNo,
    keep: true,
  },
  {
    header: "Type",
    cell: (row) => typeMeta[row.type].label,
    sort: (row) => typeMeta[row.type].label,
    priority: 2,
  },
  {
    header: "Dated",
    cell: (row) => formatDate(row.invoiceDate),
    sort: (row) => row.invoiceDate,
  },
  {
    header: "Customer",
    cell: (row) => <CustomerLink code={row.customerCode}>{row.customerName}</CustomerLink>,
    sort: (row) => row.customerName,
    csv: [
      { header: "Customer", value: (row) => row.customerCode },
      { header: "Customer name", value: (row) => row.customerName },
    ],
  },
  {
    header: "Amount",
    numeric: true,
    cell: (row) => moneyIn(signedValue(row, row.total), row),
    csv: [
      { header: "Amount", value: (row) => cents(signedValue(row, row.total)) },
      { header: "Currency", value: (row) => row.currencyCode },
    ],
    priority: 2,
  },
  {
    header: "Reason",
    manyLines: true,
    className: "min-w-32",
    cell: (row) => row.reason || "Not recorded",
    sort: (row) => row.reason,
    csv: (row) => row.reason || "Not recorded",
    keep: true,
  },
  {
    header: "Was issued",
    cell: (row) => (row.issued ? "Yes" : "No"),
    sort: (row) => (row.issued ? "Yes" : "No"),
    priority: 3,
  },
  {
    header: "Voided",
    cell: (row) => (row.voidedAt ? dateTime(row.voidedAt) : "—"),
    sort: (row) => row.voidedAt?.getTime(),
    csv: (row) => (row.voidedAt ? dateTimeForCsv(row.voidedAt) : ""),
  },
  {
    header: "By",
    cell: (row) => row.voidedBy ?? "—",
    sort: (row) => row.voidedBy,
    priority: 1,
  },
];

/** Every void number in a stretch of invoice dates and why, for the auditor. */
export function VoidNumbers() {
  const [from, setFrom] = useState(`${todayIso().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(todayIso());
  return (
    <Section title="Void numbers">
      <p className="text-muted-foreground mb-4 max-w-prose text-sm">
        Invoice and credit note numbers that were voided and are missing from what was posted, by
        invoice date, with why and who voided them.
      </p>
      <div className="mb-4 grid max-w-md gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="void-from">Void numbers from</Label>
          <Input
            id="void-from"
            type="date"
            data-shows-only
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="void-to">Void numbers to</Label>
          <Input
            id="void-to"
            type="date"
            data-shows-only
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <PeriodFilter
          label="Void numbers period"
          from={from}
          to={to}
          week={false}
          onChange={(days) => {
            setFrom(days.from);
            setTo(days.to);
          }}
        />
      </div>
      {ISO_DATE.test(from) && ISO_DATE.test(to) ? (
        <QueryView atom={voidInvoicesAtom({ from: from as IsoDate, to: to as IsoDate })}>
          {(rows) => (
            <DataTable
              label="Void numbers"
              rows={rows}
              columns={columns}
              rowKey={(row) => row.invoiceNo}
              empty="No void numbers in those dates."
              exportAs="void-numbers"
            />
          )}
        </QueryView>
      ) : (
        <p className="text-muted-foreground text-sm">Enter both dates.</p>
      )}
    </Section>
  );
}
