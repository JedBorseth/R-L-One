import { Text, View } from "@react-pdf/renderer";
import type { StocktakeDetail, StocktakeLine, StocktakePallet } from "@rl-one/domain";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { PdfDocument } from "@/components/pdf/kit/page";
import {
  listLook,
  type PdfColumn,
  PdfTable,
  type Run,
  rowItems,
} from "@/components/pdf/kit/report-table";
import { timesSigns } from "@/components/pdf/kit/text";
import { COLORS, px, textSize } from "@/components/pdf/kit/theme";
import { boardSize } from "@/components/stock/part-no";
import { countSheets } from "@/components/stock/stocktake-sheets";
import { qty } from "@/lib/format";
import { countWord } from "@/lib/units";
import { BODY, contentPx, ListPage } from "./page";

/**
 * A stocktake's count sheets to walk round with on a clipboard: every pallet by its number with a
 * blank to write its count on, blanks for stock that isn't listed, and who counted and when. No
 * costs: whoever holds the clipboard doesn't need them. What is counted and what it is worth is
 * the other print (`stocktake-pdf.tsx`).
 */

/** A blank to write on: a pallet of a line, or a line the books have no pallet for. */
export interface CountBlank {
  readonly key: string;
  readonly line: StocktakeLine;
  readonly pallet: StocktakePallet | null;
  /** The first of its line, which describes the item; the others only name it. */
  readonly first: boolean;
}

/** A sheet's blanks: one per pallet, a line's pallets together in number order. */
export const countBlanks = (
  lines: ReadonlyArray<StocktakeLine>,
  pallets: ReadonlyArray<StocktakePallet>,
): ReadonlyArray<CountBlank> =>
  lines.flatMap((line) => {
    const own = pallets.filter((p) => p.lineId === line.id);
    return (own.length === 0 ? [null] : own).map((pallet, i) => ({
      key: `${line.id}-${pallet?.palletId ?? "none"}`,
      line,
      pallet,
      first: i === 0,
    }));
  });

const LINE = "_".repeat(20);
/** Blanks at the end of each sheet for stock that isn't on it. */
const FOUND_ROWS = [1, 2, 3, 4, 5];

const columns = (
  showRefs: boolean,
  showLocations: boolean,
): ReadonlyArray<PdfColumn<CountBlank>> => {
  /** A cell describing the item, on its first row only. */
  const once = (text: (l: StocktakeLine) => string) => (b: CountBlank) =>
    b.first ? text(b.line) : "";
  return [
    ...(showLocations ? [{ header: "Location", cell: once((l) => l.locationCode) }] : []),
    {
      header: "Part",
      cell: ({ line, first }) => {
        const size = boardSize(line.partNo, line.width16ths, line.length16ths);
        // Named in full on every row: an item's pallets run on to the next page, and one sheet
        // size is stocked in more than one board.
        const look = first ? { weight: 600 as const } : { muted: true };
        return size === null
          ? [{ text: line.partNo, mono: true, ...look } satisfies Run]
          : [
              { text: size, ...look } satisfies Run,
              { text: line.partNo, mono: true, muted: true, size: 10 } satisfies Run,
            ];
      },
    },
    {
      header: "Description",
      wrap: "truncate",
      maxWidth: showRefs ? 170 : 220,
      cell: once((l) => timesSigns(l.description)),
    },
    ...(showRefs ? [{ header: "Customer ref", cell: once((l) => l.customerRef ?? "") }] : []),
    {
      header: "Pallet",
      cell: (b) =>
        b.pallet === null
          ? [{ text: "none", muted: true } satisfies Run]
          : [{ text: `P${b.pallet.palletId}`, mono: true, weight: 600 } satisfies Run],
    },
    {
      header: "Book",
      align: "right",
      cell: (b) =>
        `${qty(b.pallet?.quantity ?? b.line.currentQty)} ${countWord(b.line.unitCode, b.pallet?.quantity ?? b.line.currentQty)}`,
    },
    {
      header: "Counted",
      cell: ({ line, first }) =>
        first && line.countedQty !== null
          ? [LINE, { text: `${qty(line.countedQty)} counted so far`, muted: true, size: 10 }]
          : LINE,
    },
  ];
};

export interface CountSheetsPrint {
  readonly stocktake: StocktakeDetail;
  readonly pallets: ReadonlyArray<StocktakePallet>;
  /** The lines the screen shows. */
  readonly lines: ReadonlyArray<StocktakeLine>;
  /** What the screen is narrowed to; empty for the whole list. */
  readonly showing: ReadonlyArray<string>;
}

const Signed = ({ label }: { readonly label: string }) => (
  <Text style={{ ...textSize(px(13), 1.4286), marginRight: px(20) }}>
    {label} {LINE}
  </Text>
);

export function CountSheetsPdf({
  print,
  onLayout,
}: {
  readonly print: CountSheetsPrint;
  readonly onLayout?: OnLayout | undefined;
}) {
  const { stocktake, pallets, lines, showing } = print;
  const title = `Stocktake ${stocktake.id}`;
  const sheets = countSheets(lines);
  const width = contentPx("portrait");
  return (
    <PdfDocument title={`${title} count sheets`} onLayout={onLayout}>
      <ListPage orientation="portrait" label={`${title} count sheets`}>
        {sheets.length === 0 && (
          <Text style={{ ...BODY, ...textSize(px(14), 1.4286) }}>No lines to count.</Text>
        )}
        {sheets.map(({ sheetNo, lines: sheetLines }, i) => {
          const locations = [...new Set(sheetLines.map((l) => l.locationCode))];
          return (
            <View key={sheetNo ?? "found"} break={i > 0} style={BODY}>
              <Text style={{ ...textSize(px(20), 1.333), fontWeight: 600 }}>
                {sheetNo === null
                  ? "Found during the count"
                  : `Count sheet ${sheetNo} of ${stocktake.sheets}`}
                {locations.length === 1 ? ` · ${locations[0]}` : ""}
              </Text>
              <Text style={{ ...textSize(px(12), 1.4286), color: COLORS.muted }}>
                {[title, stocktake.description, ...showing].join(" · ")}
              </Text>
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  marginTop: px(12),
                  marginBottom: px(10),
                }}
              >
                <Signed label="Counted by" />
                <Signed label="Date" />
              </View>
              <PdfTable
                columns={columns(
                  sheetLines.some((l) => l.customerRef !== null),
                  locations.length > 1,
                )}
                items={rowItems(countBlanks(sheetLines, pallets), (b) => b.key)}
                look={listLook}
                available={width}
              />
              <View wrap={false} style={{ marginTop: px(18) }}>
                <Text style={{ ...textSize(px(13), 1.4286), fontWeight: 600 }}>
                  Stock found that isn't listed above
                </Text>
                {FOUND_ROWS.map((n) => (
                  <Text key={n} style={{ ...textSize(px(13), 1.4286), marginTop: px(12) }}>
                    Part or pallet {LINE}
                    {"   "}Where {LINE}
                    {"   "}Count {LINE}
                  </Text>
                ))}
              </View>
            </View>
          );
        })}
      </ListPage>
    </PdfDocument>
  );
}
