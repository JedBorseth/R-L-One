import { View } from "@react-pdf/renderer";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { PdfDocument } from "@/components/pdf/kit/page";
import {
  type PdfColumn,
  PdfTable,
  sheetLook,
  type TableItem,
} from "@/components/pdf/kit/report-table";
import { px } from "@/components/pdf/kit/theme";
import { BODY, contentPx, Letterhead, ListPage, type Orientation } from "./page";

/**
 * The printed lists that open with the letterhead (outstanding jobs on a machine, work-to
 * lists, the balance list): the logo, the list's name and its facts, then the table at 11px
 * with its headers on every page. Several sheets in one PDF each start a new page and count
 * their own pages.
 */

export interface ListSheet<T> {
  readonly key: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly facts?: ReadonlyArray<readonly [string, string]>;
  /** What the footer counts the pages of ("Work-to list ZZFLX"). */
  readonly label: string;
  readonly columns: ReadonlyArray<PdfColumn<T>>;
  readonly items: ReadonlyArray<TableItem<T>>;
}

export function ListSheetPdf<T>({
  title,
  orientation,
  sheets,
  onLayout,
}: {
  /** The PDF's title (what a viewer shows). */
  readonly title: string;
  readonly orientation: Orientation;
  readonly sheets: ReadonlyArray<ListSheet<T>>;
  readonly onLayout?: OnLayout | undefined;
}) {
  const width = contentPx(orientation);
  return (
    <PdfDocument title={title} onLayout={onLayout}>
      {sheets.map((sheet) => (
        <ListPage key={sheet.key} orientation={orientation} label={sheet.label}>
          <View style={BODY}>
            <Letterhead title={sheet.title} subtitle={sheet.subtitle} facts={sheet.facts} />
          </View>
          <View style={{ ...BODY, marginTop: px(16) }}>
            <PdfTable
              columns={sheet.columns}
              items={sheet.items}
              look={sheetLook}
              available={width}
            />
          </View>
        </ListPage>
      ))}
    </PdfDocument>
  );
}
