import { Text, View } from "@react-pdf/renderer";
import { isValidElement, type ReactElement } from "react";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { PdfDocument } from "@/components/pdf/kit/page";
import {
  type Cell,
  type PdfColumn,
  PdfTable,
  reportLook,
  type TableItem,
} from "@/components/pdf/kit/report-table";
import { timesSigns } from "@/components/pdf/kit/text";
import { COLORS, px, textSize } from "@/components/pdf/kit/theme";
import { type ReportColumn, type ReportGrouping, sumKnown } from "@/components/report/report";
import { noteText } from "@/components/report/report-notes";
import {
  type ReportPrint,
  type ReportPrintTable,
  textOfNode,
} from "@/components/report/report-print";
import { BODY, contentPx, ListPage } from "./page";

/**
 * A report screen (`ReportTable` and everything printed through it: the order book, the
 * production and stock reports, requirements, expected deliveries, shipped lines…) as a PDF:
 * landscape letter, the report's name and the parameters it was run for, each table with its
 * headers on every page, group subtotals and a grand total, and "<name> · Page n of m".
 *
 * It takes the screen's own `ReportColumn`s: what a column prints is its `cell` when that is
 * text (a formatted date or amount), else its `value` through `format`, as the CSV has it.
 */

const shown = <T,>(column: ReportColumn<T>, value: unknown): string => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") return column.format ? column.format(value) : String(value);
  return timesSigns(String(value));
};

/** What `column` prints for `row`. */
export const reportCellText = <T,>(column: ReportColumn<T>, row: T): string => {
  if (column.cell) {
    const text = textOfNode(column.cell(row));
    if (text !== "") return timesSigns(text);
  }
  return shown(column, column.value(row));
};

/**
 * The cell as the PDF draws it: a cell the screen draws as an element is a link to a record
 * (an order, a customer, a job), and links print in the monospaced face (`links.tsx`).
 */
const reportCell = <T,>(column: ReportColumn<T>, row: T): Cell => {
  if (column.lines) {
    const [first = "—", ...rest] = column.lines(row).filter((line) => line !== "");
    return [timesSigns(first), ...rest.map((line) => ({ text: timesSigns(line), muted: true }))];
  }
  const text = reportCellText(column, row);
  const drawn = column.cell?.(row);
  return isValidElement(drawn) && isLink(drawn) ? [{ text, mono: true }] : text;
};

/** A link component (`OrderLink`, `PartLink`…), or text the screen sets in `font-mono`. */
const isLink = (node: ReactElement): boolean => {
  if (typeof node.type === "function") return true;
  const className = (node.props as { className?: unknown }).className;
  return typeof className === "string" && /\bfont-mono\b/.test(className);
};

const tailwindWidth = (className: string, prefix: "max-w" | "min-w"): number | undefined => {
  const match = className.match(new RegExp(`\\b${prefix}-(\\d+|xs|sm|md)\\b`));
  if (!match?.[1]) return undefined;
  const named: Record<string, number> = { xs: 320, sm: 384, md: 448 };
  return named[match[1]] ?? Number(match[1]) * 4;
};

/** A report column as the PDF table draws it: alignment and widths from its classes. */
export function pdfColumnOf<T>(column: ReportColumn<T>): PdfColumn<T> {
  const className = column.className ?? "";
  const maxWidth = tailwindWidth(className, "max-w");
  const minWidth = tailwindWidth(className, "min-w");
  return {
    header: column.header,
    cell: (row) => reportCell(column, row),
    align: column.numeric ? "right" : "left",
    wrap: /\btruncate\b/.test(className)
      ? "truncate"
      : /\bwhitespace-normal\b|\bmax-w-/.test(className)
        ? "wrap"
        : "nowrap",
    ...(maxWidth !== undefined ? { maxWidth } : {}),
    ...(minWidth !== undefined ? { minWidth } : {}),
  };
}

const totalText = <T,>(column: ReportColumn<T>, rows: ReadonlyArray<T>): string | null => {
  if (column.total === undefined) return null;
  if (column.total === "sum") {
    const total = sumKnown(rows, column.value);
    return total === null ? "—" : shown(column, total);
  }
  const total = column.total(rows);
  return total === null ? null : shown(column, total);
};

/**
 * The rows as table items, as `ReportTable` shows them: groups sorted by key with their
 * subtotals (when there is more than one group), then the total.
 */
export function reportItems<T>({
  columns,
  rows,
  rowKey,
  groupBy,
}: {
  readonly columns: ReadonlyArray<ReportColumn<T>>;
  readonly rows: ReadonlyArray<T>;
  readonly rowKey: (row: T) => string;
  readonly groupBy?: ReportGrouping<T> | undefined;
}): ReadonlyArray<TableItem<T>> {
  const hasTotals = columns.some((c) => c.total !== undefined);
  const totals = (
    label: string,
    of: ReadonlyArray<T>,
    tone: "subtotal" | "total",
    key: string,
  ): TableItem<T> => ({
    kind: "totals",
    key,
    label,
    values: columns.map((c) => totalText(c, of)),
    tone,
  });
  const items: Array<TableItem<T>> = [];
  if (!groupBy) {
    for (const row of rows) items.push({ kind: "row", key: rowKey(row), row });
  } else {
    const byKey = new Map<string, Array<T>>();
    for (const row of rows) {
      const key = groupBy.key(row);
      const group = byKey.get(key);
      if (group) group.push(row);
      else byKey.set(key, [row]);
    }
    const groups = [...byKey].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
    for (const [key, groupRows] of groups) {
      items.push({
        kind: "group",
        key: `group-${key}`,
        label: timesSigns(textOfNode(groupBy.label(groupRows))),
      });
      for (const row of groupRows) items.push({ kind: "row", key: rowKey(row), row });
      if (hasTotals && groups.length > 1) {
        items.push(totals("Subtotal", groupRows, "subtotal", `subtotal-${key}`));
      }
    }
  }
  if (hasTotals && rows.length > 0) items.push(totals("Total", rows, "total", "total"));
  return items;
}

/** The page heading as it printed: "Reports", the report's name, the line under it. */
function ReportHeading({
  eyebrow,
  title,
  description,
}: {
  readonly eyebrow: string;
  readonly title: string;
  readonly description?: string | undefined;
}) {
  return (
    <View>
      {eyebrow !== "" && (
        <Text
          style={{
            ...textSize(px(12), 1.333),
            fontWeight: 500,
            color: COLORS.muted,
            marginBottom: px(4),
          }}
        >
          {eyebrow}
        </Text>
      )}
      <Text style={{ ...textSize(px(24), 1.333), fontWeight: 600, letterSpacing: px(24) * -0.02 }}>
        {title}
      </Text>
      {description && (
        <Text style={{ ...textSize(px(14), 1.4286), color: COLORS.muted, marginTop: px(4) }}>
          {description}
        </Text>
      )}
    </View>
  );
}

/** "Due: Any · Customers: All · Printed: 12/29/26", names muted; a fact named "" is its value alone. */
function ParametersLine({ facts }: { readonly facts: ReadonlyArray<readonly [string, string]> }) {
  return (
    <Text style={{ ...textSize(px(12), 1.333), color: COLORS.muted }}>
      {facts.map(([name, value], i) => (
        <Text key={i}>
          {i > 0 && " · "}
          {name === "" ? "" : `${name}: `}
          <Text style={{ color: COLORS.foreground }}>{value}</Text>
        </Text>
      ))}
    </Text>
  );
}

function ReportTablePdf({
  table,
  heading,
}: {
  readonly table: ReportPrintTable<unknown>;
  readonly heading: boolean;
}) {
  const width = contentPx("landscape");
  // Beside the table on the page, not wrapped in a box with it: react-pdf never moves the first
  // thing in a box to the next page, so the heading would stay behind at the foot of this one.
  const headed = heading && table.label;
  return (
    <>
      {headed && (
        <Text
          minPresenceAhead={px(80)}
          style={{
            ...textSize(px(14), 1.4286),
            fontWeight: 600,
            marginTop: px(16),
            marginBottom: px(4),
          }}
        >
          {table.label}
        </Text>
      )}
      {!headed && <View style={{ height: px(16) }} />}
      {table.rows.length === 0 ? (
        <Text
          style={{
            ...textSize(px(14), 1.4286),
            textAlign: "center",
            color: COLORS.muted,
            paddingVertical: px(24),
          }}
        >
          {table.empty ?? "Nothing to report for these dates."}
        </Text>
      ) : (
        <PdfTable
          columns={table.columns.map(pdfColumnOf)}
          items={reportItems(table)}
          look={reportLook}
          available={width}
        />
      )}
    </>
  );
}

/** A report as a landscape PDF, page-numbered. `printedOn` is today, as the screen shows it. */
export function ReportPdf({
  report,
  printedOn,
  onLayout,
}: {
  readonly report: ReportPrint;
  readonly printedOn: string;
  readonly onLayout?: OnLayout | undefined;
}) {
  const facts = [
    ...report.parameters.map(([name, value]) => [name, value || "—"] as const),
    ["Printed", printedOn] as const,
  ];
  return (
    <PdfDocument title={report.title} onLayout={onLayout}>
      <ListPage orientation="landscape" label={report.title}>
        <View style={BODY}>
          <ReportHeading
            eyebrow={report.eyebrow ?? "Reports"}
            title={report.title}
            description={report.description}
          />
          <View style={{ marginTop: px(12), marginBottom: px(4) }}>
            <ParametersLine facts={facts} />
          </View>
          {report.notes?.map((note, i) => (
            <Text key={i} style={{ ...textSize(px(12), 1.333), fontWeight: 500, marginTop: px(4) }}>
              {timesSigns(noteText(note))}
            </Text>
          ))}
        </View>
        {report.tables.map((table, i) => (
          <ReportTablePdf key={i} table={table} heading={report.tables.length > 1} />
        ))}
      </ListPage>
    </PdfDocument>
  );
}
