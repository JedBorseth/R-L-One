import type { IsoDate, VoidInvoice } from "@rl-one/domain";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { isDay } from "@/components/finance/closed-date";
import { signedValue, typeMeta } from "@/components/invoices/invoice-meta";
import { CustomerLink, InvoiceLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { column, LabelledInput } from "@/components/setup/setup-parts";
import { cents } from "@/lib/csv";
import { dateTime, dateTimeForCsv, formatDate, text, todayIso } from "@/lib/format";
import { voidInvoicesAtom } from "@/rpc/finance";

const columns: ReadonlyArray<Column<VoidInvoice>> = [
  column(
    "No.",
    (row) => row.invoiceNo,
    (invoiceNo) => <InvoiceLink invoiceNo={invoiceNo} />,
    { keep: true },
  ),
  column("Type", (row) => typeMeta[row.type].label, text, { priority: 2 }),
  column("Dated", (row) => row.invoiceDate, formatDate),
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
  column("Was issued", (row) => (row.issued ? "Yes" : "No"), text, { priority: 3 }),
  {
    header: "Voided",
    cell: (row) => (row.voidedAt ? dateTime(row.voidedAt) : "—"),
    sort: (row) => row.voidedAt?.getTime(),
    csv: (row) => (row.voidedAt ? dateTimeForCsv(row.voidedAt) : ""),
  },
  column(
    "By",
    (row) => row.voidedBy,
    (name) => name ?? "—",
    { priority: 1 },
  ),
];

/** Every void number in a stretch of invoice dates and why, for the auditor. */
export function VoidNumbers() {
  const [{ from, to }, setDays] = useState(() => ({
    from: `${todayIso().slice(0, 4)}-01-01`,
    to: todayIso(),
  }));
  return (
    <Section title="Void numbers">
      <p className="text-muted-foreground mb-4 max-w-prose text-sm">
        Invoice and credit note numbers that were voided and are missing from what was posted, by
        invoice date, with why and who voided them.
      </p>
      <div className="mb-4 grid max-w-md gap-4 sm:grid-cols-2">
        <LabelledInput
          id="void-from"
          label="Void numbers from"
          type="date"
          data-shows-only
          value={from}
          onValue={(day) => setDays({ from: day, to })}
        />
        <LabelledInput
          id="void-to"
          label="Void numbers to"
          type="date"
          data-shows-only
          value={to}
          onValue={(day) => setDays({ from, to: day })}
        />
        <PeriodFilter
          label="Void numbers period"
          from={from}
          to={to}
          week={false}
          onChange={setDays}
        />
      </div>
      {isDay(from) && isDay(to) ? (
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
