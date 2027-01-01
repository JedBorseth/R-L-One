import { Children, isValidElement, type ReactNode } from "react";
import type { ReportColumn, ReportGrouping } from "./report";
import type { ReportNote } from "./report-notes";

/**
 * What a report prints, as its Print button hands it to the PDF (components/pdf/report/): the
 * report's name and the parameters it was run for, then its tables, each with the screen's own
 * `ReportColumn`s. Plain data and the columns' functions; react-pdf is loaded only when the
 * PDF is made.
 */

export interface ReportPrintTable<T> {
  /** A heading over the table, printed when the report has more than one table. */
  readonly label?: string;
  readonly columns: ReadonlyArray<ReportColumn<T>>;
  readonly rows: ReadonlyArray<T>;
  readonly rowKey: (row: T) => string;
  readonly groupBy?: ReportGrouping<T> | undefined;
  /** Printed when there are no rows. */
  readonly empty?: string;
}

export interface ReportPrint {
  /** The report's name, as the page heading has it. */
  readonly title: string;
  /** Over the title: "Reports" by default. */
  readonly eyebrow?: string;
  readonly description?: string;
  /**
   * What the report was run for (the filters), as words; "Printed" and today's date are
   * added. A fact named "" prints its value alone.
   */
  readonly parameters: ReadonlyArray<readonly [string, string]>;
  /** What the figures leave out, as the screen warns: printed over the table, and in the CSV. */
  readonly notes?: ReadonlyArray<ReportNote>;
  readonly tables: ReadonlyArray<ReportPrintTable<unknown>>;
}

/** A table of rows of any type, for `ReportPrint.tables`. */
export const printTable = <T>(table: ReportPrintTable<T>): ReportPrintTable<unknown> =>
  table as unknown as ReportPrintTable<unknown>;

/** The text of something the screen draws (a link around a code, a fragment of text). */
export const textOfNode = (node: ReactNode): string => {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOfNode).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return Children.toArray(node.props.children).map(textOfNode).join("");
  }
  return "";
};
