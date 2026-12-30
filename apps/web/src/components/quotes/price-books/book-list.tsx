import type { PriceBook } from "@rl-one/domain";
import { BOARD_STALE_DAYS, boardAgeDays } from "@rl-one/domain/quoting";
import { Code, StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { SupplierLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { formatDate } from "@/lib/format";
import { ageText } from "./draft";

/** The books, one row each: pick one to edit it. */
export function BookList({
  books,
  selected,
  onSelect,
  today,
}: {
  readonly books: ReadonlyArray<PriceBook>;
  readonly selected: string | null;
  readonly onSelect: (code: string) => void;
  readonly today: string;
}) {
  const columns: ReadonlyArray<Column<PriceBook>> = [
    {
      header: "Book",
      cell: (b) => (
        <OneLine className="max-w-64" text={b.name}>
          <span className="font-semibold" aria-current={b.code === selected || undefined}>
            {b.name}
          </span>
        </OneLine>
      ),
      sort: (b) => b.name,
    },
    { header: "Code", cell: (b) => <Code>{b.code}</Code>, sort: (b) => b.code },
    {
      header: "Supplier",
      cell: (b) =>
        b.supplierCode ? (
          <SupplierLink code={b.supplierCode} />
        ) : (
          <span className="text-muted-foreground">Not linked</span>
        ),
      sort: (b) => b.supplierCode,
      priority: 1,
    },
    {
      header: "Grades",
      cell: (b) => b.body.grades.length,
      sort: (b) => b.body.grades.length,
      numeric: true,
      priority: 2,
    },
    {
      header: "Tiers",
      cell: (b) => b.body.tiers.length,
      sort: (b) => b.body.tiers.length,
      numeric: true,
      priority: 3,
    },
    { header: "Currency", cell: (b) => b.currency, sort: (b) => b.currency, priority: 2 },
    {
      header: "Prices effective",
      cell: (b) => formatDate(b.effectiveDate),
      sort: (b) => b.effectiveDate,
    },
    {
      header: "Age",
      cell: (b) => {
        const age = boardAgeDays(b.effectiveDate, today);
        return (
          <span className="inline-flex items-center gap-1.5">
            {ageText(b.effectiveDate, today)}
            {age != null && age > BOARD_STALE_DAYS && (
              <StatusBadge tone="critical">Stale</StatusBadge>
            )}
          </span>
        );
      },
      sort: (b) => boardAgeDays(b.effectiveDate, today),
    },
    {
      header: "Status",
      cell: (b) => (
        <StatusBadge tone={b.startsOn != null ? "info" : b.active ? "success" : "neutral"}>
          {b.startsOn != null
            ? `Starts ${formatDate(b.startsOn)}`
            : b.active
              ? "Active"
              : "Inactive"}
        </StatusBadge>
      ),
      sort: (b) => (b.active ? 0 : 1),
    },
  ];
  return (
    <DataTable
      label="Price books"
      rows={books}
      columns={columns}
      rowKey={(b) => b.code}
      onRowClick={(b) => onSelect(b.code)}
      rowProps={(b) => (b.code === selected ? { className: "bg-muted" } : {})}
    />
  );
}
