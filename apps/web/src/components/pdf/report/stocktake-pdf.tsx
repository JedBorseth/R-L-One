import { Text, View } from "@react-pdf/renderer";
import type { StocktakeDetail, StocktakeLine } from "@rl-one/domain";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { PdfDocument } from "@/components/pdf/kit/page";
import {
  INK,
  listLook,
  type PdfColumn,
  PdfTable,
  type Run,
  rowItems,
} from "@/components/pdf/kit/report-table";
import { timesSigns } from "@/components/pdf/kit/text";
import { COLORS, px, textSize } from "@/components/pdf/kit/theme";
import { boardSize } from "@/components/stock/part-no";
import {
  countSheets,
  type SheetValue,
  sheetValues,
  signed,
} from "@/components/stock/stocktake-sheets";
import { dateTime, money, price, qty } from "@/lib/format";
import { countWord } from "@/lib/units";
import { BODY, contentPx, ListPage } from "./page";

/**
 * A stocktake as Stock › Stocktakes › Print has it (the screen printed landscape; the sheets to
 * count on are `count-sheets-pdf.tsx`): the stocktake's name and what it covers, its progress figures, then each count
 * sheet starting a page of its own, its lines with the headers on every page, and what the
 * sheet is worth. The lines are those the screen shows (its filter and sheet); a sheet's value
 * covers every line on it, as on the screen.
 */

/** `text-amber-700`, the screen's colour for stock that moved after it was counted. */
const AMBER = "#b45309";

const varianceInk = (value: number | null) =>
  value !== null && value < 0
    ? INK.critical
    : value !== null && value > 0
      ? INK.positive
      : undefined;

const lineColumns = (
  counting: boolean,
  posted: boolean,
  showCosts: boolean,
  showRefs: boolean,
): ReadonlyArray<PdfColumn<StocktakeLine>> => [
  { header: "Location", cell: (l) => l.locationCode },
  {
    header: "Part",
    // Board by its sheet size, as the screen has it: the code alone doesn't say what to count.
    cell: (l) => {
      const found = l.addedDuringCount
        ? [{ text: "  found", muted: true, size: 10 } satisfies Run]
        : [];
      const size = boardSize(l.partNo, l.width16ths, l.length16ths);
      return size === null
        ? [[{ text: l.partNo, mono: true }, ...found]]
        : [
            [{ text: size, weight: 600 }, ...found],
            [{ text: l.partNo, mono: true, muted: true, size: 10 }],
          ];
    },
  },
  {
    header: "Description",
    wrap: "truncate",
    maxWidth: 320,
    cell: (l) => timesSigns(l.description),
  },
  ...(showRefs
    ? [{ header: "Customer ref", cell: (l: StocktakeLine) => l.customerRef ?? "" }]
    : []),
  { header: "Unit", cell: (l) => countWord(l.unitCode) },
  { header: "Book", align: "right", cell: (l) => qty(l.bookQty) },
  {
    header: "Now",
    align: "right",
    cell: (l) => [
      {
        text: qty(l.currentQty),
        ...(l.movedSince !== null ? { color: AMBER } : {}),
      },
    ],
  },
  {
    header: "Counted",
    align: "right",
    // A line to write the count on.
    cell: (l) =>
      l.countedQty === null
        ? [{ text: counting ? "________" : "—", muted: true }]
        : qty(l.countedQty),
  },
  {
    header: "Variance",
    align: "right",
    cell: (l) => {
      const ink = varianceInk(l.variance);
      return [{ text: signed(l.variance), ...(ink ? { color: ink } : {}) }];
    },
  },
  ...(showCosts
    ? ([
        {
          header: "Unit cost",
          align: "right",
          cell: (l) => (l.unitCost === 0 ? "No cost" : price(l.unitCost)),
        },
        { header: "Counted value", align: "right", cell: (l) => money(l.countedValue) },
        { header: "Variance value", align: "right", cell: (l) => money(l.varianceValue) },
      ] satisfies ReadonlyArray<PdfColumn<StocktakeLine>>)
    : []),
  { header: "Counts", align: "right", cell: (l) => qty(l.counts) },
  {
    header: "Last counted",
    cell: (l) =>
      l.lastCountedAt
        ? `${dateTime(l.lastCountedAt)}${l.lastCountedBy ? ` · ${l.lastCountedBy}` : ""}`
        : "—",
  },
  ...(posted
    ? [
        {
          header: "Posted",
          align: "right" as const,
          cell: (l: StocktakeLine) => signed(l.postedDelta),
        },
      ]
    : []),
];

function Figures({ figures }: { readonly figures: ReadonlyArray<readonly [string, string]> }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
      {figures.map(([label, value]) => (
        <View key={label} style={{ marginRight: px(32), marginBottom: px(4) }}>
          <Text style={{ ...textSize(px(12), 1.333), color: COLORS.muted }}>{label}</Text>
          <Text style={{ ...textSize(px(20), 1.4), fontWeight: 600 }}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

function ValueLine({
  found,
  value,
  filtered,
}: {
  readonly found: boolean;
  readonly value: SheetValue;
  readonly filtered: boolean;
}) {
  const label = found ? "Found stock value" : "Sheet value";
  const scope = found ? "every line found" : "every line on the sheet";
  return (
    <Text style={{ ...textSize(px(12), 1.4286), textAlign: "right", marginTop: px(6) }}>
      <Text style={{ color: COLORS.muted }}>{filtered ? `${label} (${scope})` : label}:</Text> book{" "}
      {money(value.book)} · counted {money(value.counted)} · variance {money(value.variance)}
    </Text>
  );
}

export interface StocktakePrint {
  readonly stocktake: StocktakeDetail;
  /** The line under the title, as the screen builds it (scope, location, frozen by…). */
  readonly description: string;
  readonly status: string;
  /** The lines the screen shows. */
  readonly lines: ReadonlyArray<StocktakeLine>;
  /** What the screen is narrowed to ("Variances", "Sheet 2"); empty for the whole list. */
  readonly showing: ReadonlyArray<string>;
  /** Whether the user may see costs (`costs.view`). */
  readonly showCosts: boolean;
}

export function StocktakePdf({
  print,
  onLayout,
}: {
  readonly print: StocktakePrint;
  readonly onLayout?: OnLayout | undefined;
}) {
  const { stocktake, description, status, lines, showing, showCosts } = print;
  const posted = stocktake.status === "posted";
  const counting = stocktake.status === "counting";
  const showRefs = stocktake.lines.some((l) => l.customerRef !== null);
  const columns = lineColumns(counting, posted, showCosts, showRefs);
  const sheets = countSheets(lines);
  const values = sheetValues(stocktake.lines);
  const moved = stocktake.lines.filter((l) => l.movedSince !== null).length;
  const title = `Stocktake ${stocktake.id}`;
  const width = contentPx("landscape");
  return (
    <PdfDocument title={title} onLayout={onLayout}>
      <ListPage orientation="landscape" label={title}>
        <View style={BODY}>
          <Text style={{ ...textSize(px(12), 1.333), fontWeight: 500, color: COLORS.muted }}>
            Stocktakes
          </Text>
          <Text
            style={{ ...textSize(px(24), 1.333), fontWeight: 600, letterSpacing: px(24) * -0.02 }}
          >
            {title}
            <Text style={{ ...textSize(px(12), 1.333), fontWeight: 500, color: COLORS.muted }}>
              {`   ${status}`}
            </Text>
          </Text>
          <Text style={{ ...textSize(px(14), 1.4286), color: COLORS.muted, marginTop: px(4) }}>
            {description}
          </Text>
          <View style={{ marginTop: px(16) }}>
            <Figures
              figures={[
                ["Lines counted", `${qty(stocktake.countedLines)} of ${qty(stocktake.lineCount)}`],
                ["Lines with a variance", qty(stocktake.varianceLines)],
                ...(showCosts
                  ? ([
                      ["Variance value", money(stocktake.varianceValue)],
                      ["Book value", money(stocktake.bookValue)],
                      ["Counted value", money(stocktake.countedValue)],
                    ] as const)
                  : []),
                ["Counters", qty(stocktake.counters)],
              ]}
            />
          </View>
          {counting && moved > 0 && (
            <Text style={{ ...textSize(px(12), 1.4286), color: AMBER, marginTop: px(8) }}>
              Stock moved on {qty(moved)} {moved === 1 ? "line" : "lines"} after{" "}
              {moved === 1 ? "it was" : "they were"} counted, or since the list was frozen if not
              counted. Posting sets stock to the count, so count those lines again.
            </Text>
          )}
          {showing.length > 0 && (
            <Text style={{ ...textSize(px(12), 1.333), color: COLORS.muted, marginTop: px(8) }}>
              Showing: <Text style={{ color: COLORS.foreground }}>{showing.join(" · ")}</Text>
            </Text>
          )}
        </View>
        {lines.length === 0 && (
          <Text
            style={{
              ...textSize(px(14), 1.4286),
              textAlign: "center",
              color: COLORS.muted,
              paddingVertical: px(24),
            }}
          >
            {showing.length === 0 ? "Nothing on the count list." : "No lines match."}
          </Text>
        )}
        {sheets.map(({ sheetNo, lines: sheetLines }, i) => {
          const value = values.get(sheetNo);
          return (
            // Each sheet after the first starts a page of its own.
            <View key={sheetNo ?? "found"} break={i > 0} style={{ ...BODY, marginTop: px(16) }}>
              <Text style={{ ...textSize(px(14), 1.4286), fontWeight: 600, marginBottom: px(6) }}>
                {sheetNo === null
                  ? "Found during the count"
                  : stocktake.sheets > 0
                    ? `Count sheet ${sheetNo} of ${stocktake.sheets}`
                    : "Count list"}
                <Text style={{ fontWeight: 400, color: COLORS.muted }}>
                  {` · ${title} · ${sheetLines[0]?.locationCode ?? ""}`}
                </Text>
              </Text>
              <PdfTable
                columns={columns}
                items={rowItems(sheetLines, (l) => String(l.id))}
                look={listLook}
                available={width}
              />
              {showCosts && value && (
                <ValueLine found={sheetNo === null} value={value} filtered={showing.length > 0} />
              )}
            </View>
          );
        })}
      </ListPage>
    </PdfDocument>
  );
}
