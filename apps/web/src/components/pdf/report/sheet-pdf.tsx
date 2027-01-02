import { View } from "@react-pdf/renderer";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { PdfDocument } from "@/components/pdf/kit/page";
import { type Fact, PdfFacts, PdfLetterhead } from "@/components/pdf/kit/parts";
import {
  type PdfColumn,
  PdfTable,
  sheetLook,
  type TableItem,
} from "@/components/pdf/kit/report-table";
import { px } from "@/components/pdf/kit/theme";
import { BODY, contentPx, ListPage, type Orientation } from "./page";

/** One list: its name and facts under the letterhead, then the table. */
export interface ListSheet<T> {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string;
  readonly facts: ReadonlyArray<Fact>;
  /** What the footer counts the pages of ("Work-to list ZZFLX"). */
  readonly label: string;
  readonly columns: ReadonlyArray<PdfColumn<T>>;
  readonly items: ReadonlyArray<TableItem<T>>;
}

/**
 * The printed lists that open with the letterhead (outstanding jobs on a machine, work-to lists,
 * the balance list). Several sheets in one PDF each start a new page and count their own pages.
 */
export interface ListSheets<T> {
  /** The PDF's title (what a viewer shows). */
  readonly title: string;
  readonly orientation: Orientation;
  readonly sheets: ReadonlyArray<ListSheet<T>>;
}

export function ListSheetPdf<T>({
  title,
  orientation,
  sheets,
  onLayout,
}: ListSheets<T> & { readonly onLayout: OnLayout }) {
  return (
    <PdfDocument title={title} onLayout={onLayout}>
      {sheets.map((sheet) => (
        <ListPage key={sheet.key} orientation={orientation} label={sheet.label}>
          <View style={BODY}>
            <PdfLetterhead title={sheet.title} subtitle={sheet.subtitle} gap={0}>
              <PdfFacts facts={sheet.facts} size={14} />
            </PdfLetterhead>
          </View>
          <View style={{ ...BODY, marginTop: px(16) }}>
            <PdfTable
              columns={sheet.columns}
              items={sheet.items}
              look={sheetLook}
              available={contentPx(orientation)}
            />
          </View>
        </ListPage>
      ))}
    </PdfDocument>
  );
}
