import type { Column } from "@/components/data-table";
import { CustomerLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { column } from "@/components/setup/setup-parts";
import { date } from "@/lib/format";
import { cn } from "@/lib/utils";

/** What the lists of quote requests and of design requests share. */

interface Request {
  readonly title: string;
  readonly customerCode: string | null;
  readonly company: string;
  readonly files: number;
}

export const titleColumn = (header: string): Column<Request> =>
  column(
    header,
    (r) => r.title,
    (title) => <OneLine fill>{title}</OneLine>,
    { className: fillColumn },
  );

export const customerColumn: Column<Request> = {
  header: "Customer",
  cell: (r) => (
    <OneLine text={r.company}>
      {r.customerCode === null ? (
        r.company
      ) : (
        <CustomerLink code={r.customerCode}>{r.company}</CustomerLink>
      )}
    </OneLine>
  ),
  sort: (r) => r.company,
  csv: (r) => r.company,
};

export const filesColumn: Column<Request> = {
  header: "Files",
  cell: (r) => r.files,
  sort: (r) => r.files,
  numeric: true,
  priority: 3,
};

/** The day something is due, which says so when it is late. */
export const DueOn = ({ on, late }: { readonly on: string | null; readonly late: boolean }) => (
  <span className={cn(late && "text-critical-ink font-medium")}>
    {date(on)}
    {late && " (late)"}
  </span>
);
