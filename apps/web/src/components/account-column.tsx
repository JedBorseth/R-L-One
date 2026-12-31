import { CustomerCell } from "@/components/purchasing/cells";
import type { CsvColumn } from "@/lib/csv";

interface CustomerRow {
  readonly customerCode: string | null;
  readonly customerName: string | null;
}

const csv: ReadonlyArray<CsvColumn<CustomerRow>> = [
  { header: "Customer code", value: (r) => r.customerCode },
  { header: "Customer", value: (r) => r.customerName },
];

/** A list's Customer column: the code and the name, each a column of its own in the CSV. */
export const customerColumn = {
  header: "Customer",
  cell: (r: CustomerRow) => <CustomerCell code={r.customerCode} name={r.customerName} />,
  sort: (r: CustomerRow) => r.customerName ?? r.customerCode,
  csv,
};
