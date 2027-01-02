import type { ReactNode } from "react";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { Column } from "@/components/data-table";
import { JobLink, OrderLink, PartLink, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { column } from "@/components/setup/setup-parts";
import { qty } from "@/lib/format";

/** The long column of a list, which takes the room the others leave. */
export const wide = <T,>(
  header: string,
  value: (row: T) => string | null,
  more: Partial<Column<T>> = {},
) =>
  column(header, value, (words) => <OneLine fill>{words}</OneLine>, {
    className: fillColumn,
    ...more,
  });

/** A dash for 0. */
export const some =
  (show: (value: number) => string = qty) =>
  (value: number) =>
    value > 0 ? show(value) : "—";

export const only = <T,>(has: boolean, ...items: ReadonlyArray<T>) => (has ? items : []);

/** A dash for nothing. */
export const known =
  <V,>(show: (value: V) => ReactNode) =>
  (value: V | null) =>
    value === null ? "—" : show(value);

export const cutAt = (className: string) => (words: string | null) => (
  <OneLine className={className}>{words}</OneLine>
);

export const orderLink = known((no: number) => <OrderLink orderNo={no} />);
export const jobLink = known((no: number) => <JobLink woNo={no} />);
export const poLink = known((no: number) => <PurchaseOrderLink poNo={no} />);

export const partColumn: Column<{ readonly partId: number; readonly partNo: string }> = {
  header: "Part",
  cell: (row) => <PartLink partId={row.partId}>{row.partNo}</PartLink>,
  sort: (row) => row.partNo,
};

export const palletNo = (no: number) => <span className="font-mono">{no}</span>;

export const badgeColumn = <T,>(
  of: (row: T) => { readonly tone: Tone; readonly label: string } | null,
): Column<T> => ({
  header: "Status",
  cell: (row) => {
    const status = of(row);
    return status && <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
  },
  sort: (row) => of(row)?.label,
});

export const change = (by: number) => (by > 0 ? `+${qty(by)}` : qty(by));
