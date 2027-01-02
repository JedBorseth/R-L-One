import type { AccountingExport } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { Fragment } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { WhenOpen } from "@/components/links";
import { Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { dateTime, dateTimeForCsv, formatInteger } from "@/lib/format";
import { accountingExportsAtom } from "@/rpc/finance";

const kinds: Record<AccountingExport["kind"], string> = {
  invoices: "Sales invoices",
  supplier_invoices: "Supplier invoices",
};
const howText = (e: AccountingExport) =>
  e.reason === "file"
    ? "Export file"
    : e.reference
      ? `Marked posted, ${e.reference}`
      : "Marked posted";

const changedText = (e: AccountingExport) =>
  [
    ...e.changed.map((d) => d.documentNo),
    ...e.removed.map((document) => `${document} removed`),
  ].join(", ");

const columns: ReadonlyArray<Column<AccountingExport>> = [
  {
    header: "Given",
    cell: (e) => dateTime(e.madeAt),
    sort: (e) => e.madeAt,
    csv: (e) => dateTimeForCsv(e.madeAt),
    keep: true,
  },
  { header: "What", cell: (e) => kinds[e.kind], sort: (e) => kinds[e.kind] },
  { header: "How", cell: howText, sort: howText, priority: 2 },
  { header: "By", cell: (e) => e.madeByName ?? "—", sort: (e) => e.madeByName, priority: 3 },
  {
    header: "Documents",
    cell: (e) => formatInteger(e.documents),
    numeric: true,
    sort: (e) => e.documents,
  },
  {
    header: "Changed since",
    cell: (e) =>
      e.changed.length + e.removed.length === 0 ? (
        <span className="text-muted-foreground">Nothing</span>
      ) : (
        <span className="text-warning-ink">
          {e.changed.map((d, i) => (
            <Fragment key={d.id}>
              {i > 0 && ", "}
              {e.kind === "invoices" ? (
                <Link
                  to="/invoices/$invoiceNo"
                  params={{ invoiceNo: String(d.id) }}
                  className="underline"
                >
                  {d.documentNo}
                </Link>
              ) : (
                <WhenOpen to="/supplier-invoices/$id" otherwise={d.documentNo}>
                  <Link
                    to="/supplier-invoices/$id"
                    params={{ id: String(d.id) }}
                    className="underline"
                  >
                    {d.documentNo}
                  </Link>
                </WhenOpen>
              )}
            </Fragment>
          ))}
          {e.changed.length > 0 && e.removed.length > 0 && ", "}
          {e.removed.map((document) => `${document} removed`).join(", ")}
        </span>
      ),
    sort: (e) => e.changed.length + e.removed.length,
    csv: changedText,
  },
];

/** What accounting was given, sales and suppliers', and what in each has changed since. */
export function AccountingExportsSection() {
  return (
    <Section
      title="Files given to accounting"
      description="Every file noted as given to accounting, and every batch marked posted: the last 100. A document that changed afterwards is named until someone notes it as corrected in QuickBooks."
    >
      <QueryView atom={accountingExportsAtom}>
        {(rows) => (
          <DataTable
            label="Files given to accounting"
            rows={rows}
            columns={columns}
            rowKey={(e) => e.id}
            empty="Nothing has been given to accounting yet."
            exportAs="files-given-to-accounting"
          />
        )}
      </QueryView>
    </Section>
  );
}
