import { CustomerLink, JobLink, PartLink } from "@/components/links";
import { date, formatInteger, formatMoney, formatNumber, price } from "@/lib/format";
import { formatHours, type ReportColumn, type ReportGrouping, roundTo } from "./report";

/*
 * What the reports' columns have in common. First how a figure shows and whether it adds up:
 * spread one into a column, `{ header: "Run h", value: (l) => l.runHours, ...hours }`.
 */

export const hours = { numeric: true, format: formatHours, total: "sum" } as const;
/** Whole numbers: sheets, boxes, stops. */
export const count = { numeric: true, format: formatInteger, total: "sum" } as const;
export const money = { numeric: true, format: formatMoney, total: "sum" } as const;
/** An amount that isn't added up. */
export const amount = { numeric: true, format: formatMoney } as const;
/** A price or cost of one, to four places. */
export const unitPrice = { numeric: true, format: price } as const;
/** To two places, and not added up: the rows can be in different units. */
export const quantity = { numeric: true, format: formatNumber } as const;
export const wholeSqFt = {
  numeric: true,
  format: (value: number) => formatNumber(roundTo(value, 0)),
  total: "sum",
} as const;

export const dateColumn = <T,>(
  header: string,
  value: (row: T) => string | null | undefined,
): ReportColumn<T> => ({ header, value, cell: (row) => date(value(row)) });

export const jobColumn: ReportColumn<{ readonly woNo: number }> = {
  header: "Job",
  value: (row) => row.woNo,
  cell: (row) => <JobLink woNo={row.woNo} />,
};
/** The job an order or PO line has, if any. */
export const worksOrderColumn: ReportColumn<{ readonly worksOrderNo: number | null }> = {
  header: "Job",
  value: (row) => row.worksOrderNo,
  cell: (row) => (row.worksOrderNo ? <JobLink woNo={row.worksOrderNo} /> : "—"),
};
export const customerColumn: ReportColumn<{ readonly customerCode: string | null }> = {
  header: "Customer",
  value: (row) => row.customerCode,
  cell: (row) => (row.customerCode ? <CustomerLink code={row.customerCode} /> : "—"),
};
export const partColumn: ReportColumn<{ readonly partId: number; readonly partNo: string }> = {
  header: "Part",
  value: (row) => row.partNo,
  cell: (row) => <PartLink partId={row.partId}>{row.partNo}</PartLink>,
};
export const descriptionColumn: ReportColumn<{ readonly description: string | null }> = {
  header: "Description",
  value: (row) => row.description,
  className: "max-w-xs truncate",
};

export const bySupplier: ReportGrouping<{
  readonly supplierCode: string;
  readonly supplierName: string;
}> = {
  key: (row) => row.supplierCode,
  label: (rows) => `${rows[0]!.supplierCode} ${rows[0]!.supplierName}`,
};

export const byCustomer: ReportGrouping<{
  readonly customerCode: string;
  readonly customerName: string;
}> = {
  key: (row) => row.customerCode,
  label: (rows) => `${rows[0]!.customerCode} ${rows[0]!.customerName}`,
};
