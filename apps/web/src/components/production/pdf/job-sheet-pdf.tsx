import { Page, Text, View } from "@react-pdf/renderer";
import type { DocketType, ItemFlag, JobSheet } from "@rl-one/domain";
import { lineInstructions } from "@rl-one/domain/literals";
import { createContext, type ReactNode, useContext } from "react";
import { PdfBarcode } from "@/components/pdf/kit/barcode";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { PdfDocument } from "@/components/pdf/kit/page";
import type { PdfStyle as Style } from "@/components/pdf/kit/theme";
import { WRAP_ANYWHERE } from "@/components/pdf/kit/wrap";
import {
  componentSource,
  docketTitle,
  fluteText,
  isKit,
  NO_KIT_PARTS_TEXT,
  noBoardText,
  noStepsText,
  operationTexts,
} from "@/components/production/docket-facts";
import { innerSleeveFigures, NO_SLEEVE_TEXT } from "@/components/production/docket-figures";
import {
  boardOrderText,
  boardRows,
  checkBand,
  type DocketBand,
  type DocketRow,
  footerText,
  itemChecks,
  jobFacts,
  jobNotes,
  LAMINATOR_TEXT,
  laminatedBand,
  linerTagText,
  madeOfBands,
  packingRows,
  pageSubtitle,
  pageTitle,
  SIXTEENTHS,
  sleeveFacts,
  toolingBands,
} from "@/components/production/docket-page";
import {
  type LaminatedInner,
  laminatedInner,
  outerOperations,
} from "@/components/production/laminate-inner";
import { type SpecFact, specFacts } from "@/components/production/spec-facts";
import { formatDate, formatInteger, formatNumber } from "@/lib/format";
import { DrawingsRow, docketFigures } from "./drawings";
import { Flags } from "./flags";
import { measure, timesSign } from "./metrics";
import {
  BORDER,
  DOCKET_CONTENT,
  DOCKET_MARGIN,
  INK,
  LETTER,
  MONO,
  PAPER,
  SANS,
  scaleOf,
} from "./theme";

/**
 * The job sheet as a PDF: what components/production/job-sheet-document.tsx shows on screen, one
 * letter page per job (two for a laminated box), every word in black.
 *
 * A PDF is laid out once, so the room the browser fills as it prints (`PrintSheet onePage`) is
 * found by trying (fit.tsx) and handed in as `fit`.
 */

export interface DocketFit {
  /** 1, or less for a docket printed scaled down to fit (CSS `zoom`). */
  readonly zoom: number;
  /** The drawings' height limit, CSS pixels: 170 plus half the room to spare, up to 260. */
  readonly figureMax: number;
}

export const DEFAULT_FIT: DocketFit = { zoom: 1, figureMax: 170 };

type DocketSide = "outer" | "inner";

export interface DocketInput {
  readonly sheet: JobSheet;
  readonly docket?: DocketType | undefined;
  readonly seeCad?: boolean | undefined;
  readonly flags?: ReadonlyArray<ItemFlag> | undefined;
  readonly fit?: { readonly [side in DocketSide]?: DocketFit } | undefined;
}

const innerOf = ({ sheet, docket = sheet.docketType }: DocketInput) =>
  docket === "laminated" ? laminatedInner(sheet) : null;

export const docketPages = (input: DocketInput): ReadonlyArray<DocketSide> =>
  innerOf(input) ? ["outer", "inner"] : ["outer"];

export function JobSheetsPdf({
  dockets,
  title,
  onLayout,
}: {
  readonly dockets: ReadonlyArray<DocketInput>;
  readonly title?: string | undefined;
  readonly onLayout?: OnLayout | undefined;
}) {
  const first = dockets[0]?.sheet.woNo;
  return (
    <PdfDocument
      title={
        title ?? (dockets.length === 1 ? `Job sheet ${first}` : `${dockets.length} job sheets`)
      }
      onLayout={onLayout}
    >
      {dockets.flatMap((input) =>
        docketPages(input).map((side) => (
          <DocketPage
            key={`${input.sheet.woNo}-${side}`}
            input={input}
            side={side}
            fit={input.fit?.[side] ?? DEFAULT_FIT}
          />
        )),
      )}
    </PdfDocument>
  );
}

/** One docket page alone, as tall as its contents, for fitting it (fit.tsx). */
export function DocketProbe({
  input,
  page,
  fit,
  onLayout,
}: {
  readonly input: DocketInput;
  readonly page: DocketSide;
  readonly fit: DocketFit;
  readonly onLayout: OnLayout;
}) {
  return (
    <PdfDocument title="Job sheet" onLayout={onLayout}>
      <DocketPage input={input} side={page} fit={fit} probe />
    </PdfDocument>
  );
}

export const DOCKET_FILL = 0.97;

/** Tall enough that a docket being measured never breaks onto another page. */
export const PROBE_PAGES = 4;

/** The docket's content width in CSS pixels (7.5 in), and a box's inside (border and px-3). */
const SHEET_WIDTH = 720;
const BOX_INSIDE = SHEET_WIDTH - 2 - 24;

/** CSS pixels to points at the page's zoom. */
const PageScale = createContext(scaleOf(1));
const useScale = () => useContext(PageScale);

interface SideProps {
  readonly input: DocketInput;
  readonly figureMax: number;
}

function DocketPage({
  input,
  side,
  fit,
  probe = false,
}: {
  readonly input: DocketInput;
  readonly side: DocketSide;
  readonly fit: DocketFit;
  readonly probe?: boolean;
}) {
  const s = scaleOf(fit.zoom);
  const inner = innerOf(input);
  return (
    <Page
      size={probe ? [LETTER.width, LETTER.height * PROBE_PAGES] : "LETTER"}
      style={{
        paddingVertical: DOCKET_MARGIN.vertical,
        paddingHorizontal: DOCKET_MARGIN.horizontal,
        fontFamily: SANS,
        color: INK,
        backgroundColor: PAPER,
      }}
    >
      {/* Never broken onto another page. (Not on the Page: that would make it a short page.) */}
      <View
        wrap={false}
        style={{
          fontSize: s(12),
          lineHeight: 1.375,
          width: DOCKET_CONTENT.width * fit.zoom,
          alignSelf: "center",
          gap: s(8),
          ...(probe ? {} : { minHeight: DOCKET_CONTENT.height * DOCKET_FILL }),
        }}
      >
        <PageScale.Provider value={s}>
          {side === "inner" && inner ? (
            <InnerSleeveSide input={input} inner={inner} figureMax={fit.figureMax} />
          ) : (
            <OuterSide input={input} inner={inner} figureMax={fit.figureMax} />
          )}
        </PageScale.Provider>
      </View>
    </Page>
  );
}

function OuterSide({
  input,
  inner,
  figureMax,
}: SideProps & { readonly inner: LaminatedInner | null }) {
  const s = useScale();
  const { sheet, docket = sheet.docketType, seeCad = false } = input;
  const style = [sheet.styleNo, sheet.styleDescription].filter(Boolean).join(" ");
  const checks = checkBand(sheet);
  const tooling = docket === "labour" ? [] : toolingBands(sheet);
  return (
    <>
      <DocketHeader
        input={input}
        title={inner ? "Laminated · Outer box" : docketTitle(docket, sheet)}
        page={inner ? "Page 1 of 2" : undefined}
      />

      {checks && <Band band={checks} />}
      {tooling.length > 0 && (
        <View style={{ gap: s(6) }}>
          {tooling.map((band, i) => (
            <Band key={i} band={band} />
          ))}
        </View>
      )}
      {madeOfBands(sheet, docket, inner, timesSign).map((band, i) => (
        <Band key={i} band={band} />
      ))}

      <Box>
        <ProductHeading
          name={sheet.description || sheet.partNo}
          detail={[style, fluteText(sheet)].filter(Boolean).join(" · ")}
          liner={isKit(sheet) ? null : linerTagText(sheet.board)}
        />
        <View style={{ marginTop: s(6) }}>
          <DrawingsRow
            figures={docketFigures(sheet, docket, seeCad, inner)}
            width={BOX_INSIDE}
            maxHeight={figureMax}
            idPrefix={`wo${sheet.woNo}-outer`}
            s={s}
          />
        </View>
        {itemChecks(sheet).map((check) => (
          <Text
            key={check}
            style={{
              marginTop: s(4),
              borderWidth: s(2),
              borderColor: INK,
              borderRadius: s(2),
              paddingHorizontal: s(8),
              paddingVertical: s(2),
              fontWeight: 700,
            }}
          >
            {check}
          </Text>
        ))}
        <FactsGrid facts={specFacts(sheet, docket, { tooling: false, hasInner: inner !== null })} />
      </Box>

      <Notes sheet={sheet} />

      {isKit(sheet) && (
        <Box title="Kit components">
          {sheet.kitComponents?.length ? (
            <KitComponents components={sheet.kitComponents} />
          ) : (
            <Text style={{ fontSize: s(15), fontWeight: 700 }}>{NO_KIT_PARTS_TEXT}</Text>
          )}
        </Box>
      )}

      <Box title={docket === "labour" ? "Steps" : inner ? "Outer route" : "Machine route"}>
        <RouteTable sheet={sheet} operations={outerOperations(sheet)} />
      </Box>

      <SideBySide>
        {(docket !== "labour" || sheet.board) && (
          <Box title={inner ? "Outer board" : "Board"} grow>
            <BoardBlock board={sheet.board} job={sheet} />
          </Box>
        )}
        <Box title="Packing" grow>
          <WriteIns labels={["Total", "Checked"]}>
            <Rows rows={packingRows(sheet)} />
          </WriteIns>
        </Box>
      </SideBySide>

      <DocketFooter sheet={sheet} />
    </>
  );
}

function InnerSleeveSide({
  input,
  inner,
  figureMax,
}: SideProps & { readonly inner: LaminatedInner }) {
  const s = useScale();
  const { sheet } = input;
  return (
    <>
      <DocketHeader input={input} title="Laminated · Inner sleeve" page="Page 2 of 2" />

      <Band band={laminatedBand("inner", inner)} />

      <Box>
        <ProductHeading
          name={`Inner sleeve for ${sheet.description || sheet.partNo}`}
          detail={[
            "Sleeve",
            inner.board?.fluteCode && `${inner.board.fluteCode} flute`,
            inner.piecesPerBox > 1 && `${inner.piecesPerBox} a box`,
          ]
            .filter(Boolean)
            .join(" · ")}
          liner={linerTagText(inner.board)}
        />
        <View style={{ marginTop: s(6) }}>
          <DrawingsRow
            figures={innerSleeveFigures(sheet, inner)}
            width={BOX_INSIDE}
            maxHeight={figureMax}
            idPrefix={`wo${sheet.woNo}-inner`}
            s={s}
          >
            {!inner.sleeve && (
              <View
                style={{
                  width: s(420),
                  height: s(150),
                  justifyContent: "center",
                  borderWidth: s(2),
                  borderStyle: "dashed",
                  borderColor: INK,
                  borderRadius: s(6),
                  padding: s(12),
                }}
              >
                <Text style={{ fontSize: s(13), fontWeight: 600 }}>{NO_SLEEVE_TEXT}</Text>
              </View>
            )}
          </DrawingsRow>
        </View>
        <FactsGrid facts={sleeveFacts(sheet, inner)} />
      </Box>

      <Notes sheet={sheet} />

      <Box title="Inner route">
        <RouteTable sheet={sheet} operations={inner.operations} />
      </Box>

      <SideBySide>
        <Box title="Inner board" grow>
          <BoardBlock board={inner.board} />
        </Box>
        <Box title="Next: the laminator" grow>
          <WriteIns labels={["Sleeves made", "Checked"]}>
            <Text style={{ fontWeight: 500 }}>{LAMINATOR_TEXT}</Text>
          </WriteIns>
        </Box>
      </SideBySide>

      <DocketFooter sheet={sheet} />
    </>
  );
}

function DocketHeader({
  input: { sheet, flags = [] },
  title,
  page,
}: {
  readonly input: DocketInput;
  readonly title: string;
  readonly page: string | undefined;
}) {
  const s = useScale();
  const instructions = lineInstructions(sheet);
  const subtitle = pageSubtitle(sheet, page);
  const wide = { fontSize: s(20), lineHeight: 1.25, fontWeight: 700 } as const;
  return (
    <>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: s(16),
          borderBottomWidth: s(2),
          borderBottomColor: INK,
          paddingBottom: s(6),
        }}
      >
        <View style={{ flexShrink: 1 }}>
          <Text
            style={{
              fontSize: s(24),
              lineHeight: 1.25,
              fontWeight: 700,
              letterSpacing: s(24 * 0.06),
              textTransform: "uppercase",
            }}
          >
            {pageTitle(sheet, title)}
          </Text>
          {subtitle && <Text style={{ fontSize: s(12), lineHeight: 1.33 }}>{subtitle}</Text>}
          {instructions.length > 0 && (
            <Text style={{ fontSize: s(14), lineHeight: 1.43, fontWeight: 700 }}>
              {instructions.join(" · ")}
            </Text>
          )}
          <Flags s={s} flags={flags} size={14} />
        </View>
        <PdfBarcode value={String(sheet.woNo)} width={s(288)} height={s(44)} />
      </View>

      <View
        style={{
          borderWidth: s(1),
          borderColor: BORDER,
          borderRadius: s(6),
          paddingHorizontal: s(12),
          paddingVertical: s(6),
        }}
      >
        <View style={{ flexDirection: "row", gap: s(24) }}>
          <Fact label="Customer" value={{ ...wide, maxLines: 2 }} grow>
            {sheet.customerName ?? "Stock job"}
            {sheet.customerCode && (
              <Text style={{ fontFamily: MONO, fontSize: s(16), fontWeight: 400 }}>
                {"  "}
                {sheet.customerCode}
              </Text>
            )}
          </Fact>
          <Fact label="Customer PO" value={{ ...wide, maxLines: 2 }} pasted>
            {sheet.customerPo || "—"}
          </Fact>
        </View>
        <View
          style={{
            marginTop: s(4),
            borderTopWidth: s(1),
            borderTopColor: BORDER,
            paddingTop: s(4),
            flexDirection: "row",
            gap: s(24),
          }}
        >
          {jobFacts(sheet).map(({ label, value, large, mono }, i, all) => (
            <Fact
              key={label}
              label={label}
              value={{
                ...(large
                  ? { fontSize: s(16), lineHeight: 1.5, fontWeight: 600 }
                  : { fontWeight: 500 }),
                ...(mono ? { fontFamily: MONO } : {}),
                maxLines: 1,
              }}
              grow={i === all.length - 1}
            >
              {value}
            </Fact>
          ))}
        </View>
      </View>
    </>
  );
}

function ProductHeading({
  name,
  detail,
  liner,
}: {
  readonly name: string;
  readonly detail: string;
  readonly liner: string | null;
}) {
  const s = useScale();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        justifyContent: "space-between",
        gap: s(12),
      }}
    >
      {/* The name takes what the style leaves it, and both wrap: neither runs over the other. */}
      <Text
        style={{
          flexGrow: 1,
          flexShrink: 1,
          flexBasis: 0,
          fontSize: s(16),
          lineHeight: 1.5,
          fontWeight: 600,
        }}
      >
        {timesSign(name)}
      </Text>
      <Text style={{ flexShrink: 0, maxWidth: "45%", paddingBottom: s(2), textAlign: "right" }}>
        {detail}
        {liner !== null && detail !== "" ? " · " : ""}
        {liner !== null && <Text style={{ fontWeight: 600 }}>{liner}</Text>}
      </Text>
    </View>
  );
}

function Notes({ sheet }: { readonly sheet: JobSheet }) {
  const notes = jobNotes(sheet);
  if (notes.length === 0) return null;
  return (
    <Box title="Notes" warning>
      {notes.map((n, i) => (
        <Text key={i}>{n}</Text>
      ))}
    </Box>
  );
}

function DocketFooter({ sheet }: { readonly sheet: JobSheet }) {
  const s = useScale();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        justifyContent: "space-between",
        gap: s(16),
        borderTopWidth: s(1),
        borderTopColor: BORDER,
        paddingTop: s(4),
        fontSize: s(10),
      }}
    >
      {/* No basis of its own, so a long line wraps in the room the chart leaves. */}
      <Text style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0 }}>{footerText(sheet)}</Text>
      <View
        style={{
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          fontSize: s(6.5),
          lineHeight: 1.15,
        }}
      >
        <Text style={{ paddingRight: s(4), fontWeight: 600 }}>16ths</Text>
        {SIXTEENTHS.map((x) => (
          <View
            key={x.fraction}
            style={{
              borderLeftWidth: s(0.5),
              borderLeftColor: BORDER,
              paddingHorizontal: s(2),
              alignItems: "center",
            }}
          >
            <Text style={{ fontWeight: 600 }}>{x.fraction}</Text>
            <Text>{x.decimal}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function Box({
  title,
  warning = false,
  grow = false,
  children,
}: {
  readonly title?: string;
  readonly warning?: boolean;
  readonly grow?: boolean;
  readonly children: ReactNode;
}) {
  const s = useScale();
  return (
    <View
      style={{
        borderWidth: s(warning ? 2 : 1),
        borderColor: warning ? INK : BORDER,
        borderRadius: s(6),
        paddingHorizontal: s(12),
        paddingVertical: s(6),
        ...(grow ? { flexGrow: 1, flexBasis: 0 } : {}),
      }}
    >
      {title && (
        <Text
          style={{
            marginBottom: s(4),
            fontSize: s(11),
            lineHeight: 1.375,
            fontWeight: 600,
            letterSpacing: s(11 * 0.06),
            textTransform: "uppercase",
          }}
        >
          {title}
        </Text>
      )}
      {children}
    </View>
  );
}

function SideBySide({ children }: { readonly children: ReactNode }) {
  const s = useScale();
  return <View style={{ flexGrow: 1, flexDirection: "row", gap: s(10) }}>{children}</View>;
}

function Fact({
  label,
  value,
  grow = false,
  pasted = false,
  children,
}: {
  readonly label: string;
  /** Cut short with an ellipsis past its `maxLines`. */
  readonly value: Style;
  readonly grow?: boolean;
  /**
   * A PO pasted in may be one long run with no space, which would run off the page: it breaks
   * anywhere, and takes under half the row.
   */
  readonly pasted?: boolean;
  readonly children: ReactNode;
}) {
  const s = useScale();
  return (
    <View
      style={{
        ...(grow ? { flexGrow: 1, flexShrink: 1, flexBasis: 0 } : { flexShrink: 0 }),
        ...(pasted ? { maxWidth: "45%" } : {}),
      }}
    >
      <Text style={{ fontSize: s(10.5) }}>{label}</Text>
      <Text {...(pasted ? WRAP_ANYWHERE : {})} style={{ ...value, textOverflow: "ellipsis" }}>
        <Text>{children}</Text>
      </Text>
    </View>
  );
}

function FactsGrid({ facts }: { readonly facts: ReadonlyArray<SpecFact> }) {
  const s = useScale();
  if (facts.length === 0) return null;
  const gap = 16;
  const column = (BOX_INSIDE - 3 * gap) / 4;
  return (
    <View
      style={{
        marginTop: s(8),
        borderTopWidth: s(1),
        borderTopColor: BORDER,
        paddingTop: s(6),
        flexDirection: "row",
        flexWrap: "wrap",
        columnGap: s(gap),
        rowGap: s(6),
      }}
    >
      {facts.map((fact) => (
        <View key={fact.key} style={{ width: s(fact.wide ? 2 * column + gap : column) }}>
          <Text style={{ fontSize: s(10.5) }}>{fact.label}</Text>
          <Text style={{ fontWeight: 500 }}>{fact.value || "—"}</Text>
          {fact.detail ? <Text style={{ fontSize: s(10.5) }}>{fact.detail}</Text> : null}
        </View>
      ))}
    </View>
  );
}

function Band({ band: { label, note, facts } }: { readonly band: DocketBand }) {
  const s = useScale();
  const size = label.length > 8 ? 15 : 18;
  return (
    <View
      wrap={false}
      style={{
        flexDirection: "row",
        borderWidth: s(2),
        borderColor: INK,
        borderRadius: s(6),
        overflow: "hidden",
      }}
    >
      <View
        style={{
          width: s(128),
          flexShrink: 0,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: INK,
          paddingHorizontal: s(8),
        }}
      >
        <Text
          style={{
            color: PAPER,
            textAlign: "center",
            lineHeight: 1.25,
            fontWeight: 800,
            fontSize: s(size),
            letterSpacing: s(size * 0.08),
            textTransform: "uppercase",
          }}
        >
          {label}
        </Text>
      </View>
      <View style={{ flexGrow: 1, flexShrink: 1, paddingHorizontal: s(12), paddingVertical: s(4) }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: s(32), rowGap: s(4) }}>
          {facts.map(({ label: name, value, missing }, i) => (
            <View key={i}>
              <Text style={{ fontSize: s(10.5) }}>{name}</Text>
              <Text
                style={{
                  fontSize: s(15),
                  lineHeight: 1.4,
                  fontWeight: missing ? 600 : 700,
                  // No italics in the PDF's fonts.
                  ...(missing ? { transform: "skewX(-10deg)" } : {}),
                }}
              >
                {value}
              </Text>
            </View>
          ))}
        </View>
        {note && (
          <Text style={{ marginTop: s(2), fontSize: s(11), lineHeight: 1.375, fontWeight: 600 }}>
            {note}
          </Text>
        )}
      </View>
    </View>
  );
}

function BoardBlock({
  board,
  job,
}: {
  readonly board: JobSheet["board"];
  readonly job?: JobSheet;
}) {
  const s = useScale();
  if (!board) return <Text>{job ? noBoardText(job) : "No board on the item."}</Text>;
  return (
    <View style={{ flexGrow: 1, gap: s(6) }}>
      <Rows rows={boardRows(board, job)} />
      <WriteBox>
        <Text style={{ fontSize: s(10.5) }}>Sheets received</Text>
      </WriteBox>
      {job?.boardOrders.map((o) => (
        <Text key={`${o.poNo}-${o.lineNo}`} style={{ fontSize: s(11) }}>
          <Text style={{ fontFamily: MONO }}>PO {o.poNo}</Text>
          {boardOrderText(o)}
        </Text>
      ))}
    </View>
  );
}

function Rows({ rows }: { readonly rows: ReadonlyArray<DocketRow> }) {
  const s = useScale();
  const labelWidth = Math.max(...rows.map((r) => measure(r.label, 12))) + 1;
  return (
    <View style={{ gap: s(2) }}>
      {rows.map(({ label, value, aside, capitals }) => (
        <View key={label} style={{ flexDirection: "row", gap: s(12) }}>
          <Text style={{ width: s(labelWidth) }}>{label}</Text>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, fontWeight: 500 }}>
            <Text
              style={
                capitals
                  ? { fontWeight: 800, letterSpacing: s(12 * 0.06), textTransform: "uppercase" }
                  : {}
              }
            >
              {value}
              {aside && <Text style={{ fontWeight: 400 }}>{aside}</Text>}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function WriteBox({ children }: { readonly children?: ReactNode }) {
  const s = useScale();
  return (
    <View
      style={{
        flexGrow: 1,
        minHeight: s(64),
        borderWidth: s(1),
        borderColor: BORDER,
        borderRadius: s(2),
        paddingHorizontal: s(6),
        paddingTop: s(2),
      }}
    >
      {children}
    </View>
  );
}

const WRITE_LINE = "#7a7672";

function WriteIns({
  labels,
  children,
}: {
  readonly labels: ReadonlyArray<string>;
  readonly children: ReactNode;
}) {
  const s = useScale();
  return (
    <View style={{ flexGrow: 1, gap: s(6) }}>
      {children}
      <WriteBox />
      <View style={{ flexDirection: "row", gap: s(8), fontSize: s(11) }}>
        {labels.map((label) => (
          <View
            key={label}
            style={{
              flexGrow: 1,
              flexBasis: 0,
              flexDirection: "row",
              alignItems: "flex-end",
              gap: s(4),
            }}
          >
            <Text>{label}</Text>
            <View
              style={{
                flexGrow: 1,
                height: s(16),
                borderBottomWidth: s(1),
                borderBottomColor: WRITE_LINE,
              }}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

function KitComponents({
  components,
}: {
  readonly components: NonNullable<JobSheet["kitComponents"]>;
}) {
  const s = useScale();
  const right = { textAlign: "right" } as const;
  const row = (
    key: string,
    cells: readonly [ReactNode, string, string, string, string],
    style: Style,
  ) => (
    <View key={key} wrap={false} style={{ flexDirection: "row", gap: s(10), ...style }}>
      <Text style={{ width: s(130) }}>{cells[0]}</Text>
      <Text style={{ flex: 1 }}>{cells[1]}</Text>
      <Text style={{ width: s(48), ...right }}>{cells[2]}</Text>
      <Text style={{ width: s(60), ...right }}>{cells[3]}</Text>
      <Text style={{ width: s(190) }}>{cells[4]}</Text>
    </View>
  );
  return (
    <View style={{ fontSize: s(ROUTE_TEXT) }}>
      {row("head", ["Component", "Description", "Per kit", "Needed", "From"], { fontWeight: 500 })}
      {components.map((c) =>
        row(
          c.partNo,
          [
            <Text key="part" style={{ fontFamily: MONO, fontWeight: 500 }}>
              {c.partNo}
            </Text>,
            timesSign(c.description || "—"),
            formatNumber(c.qtyPerKit),
            formatNumber(c.requiredQty),
            componentSource(c),
          ],
          { paddingVertical: s(3), borderTopWidth: s(1), borderTopColor: BORDER },
        ),
      )}
    </View>
  );
}

type Operations = JobSheet["operations"];

const COL = { n: 20, good: 96, initials: 96 } as const;

const ROUTE_TEXT = 11.5;
const monoWidth = (text: string) => text.length * 0.6 * ROUTE_TEXT;

/**
 * The route's other columns as the browser's automatic table layout sizes them: each its widest
 * cell, then the room to spare shared in proportion; when they are too wide together, the dates
 * and quantities keep theirs and the machine and operation share what is left.
 */
const routeColumns = (operations: Operations, does: ReadonlyMap<number, string>) => {
  const widest = (header: string, cell: (op: Operations[number]) => number) =>
    Math.max(measure(header, ROUTE_TEXT, 500), ...operations.map(cell));
  const machine = widest("Machine", (op) =>
    op.outsideProcess !== null
      ? measure(`Outwork: ${op.outsideProcess}`, ROUTE_TEXT, 500)
      : monoWidth(op.machineCode) +
        (op.machineDescription ? measure(` ${op.machineDescription}`, ROUTE_TEXT) : 0),
  );
  const operation = widest("Operation", (op) => measure(does.get(op.seq) ?? "—", ROUTE_TEXT));
  const planned = widest("Planned", (op) => measure(formatDate(op.plannedOn), ROUTE_TEXT));
  const qty = widest("Qty", (op) => measure(formatInteger(op.plannedQty), ROUTE_TEXT));
  const room = BOX_INSIDE - COL.n - COL.good - COL.initials;
  const all = machine + operation + planned + qty;
  if (all <= room) {
    const k = room / all;
    return { machine: machine * k, operation: operation * k, planned: planned * k, qty: qty * k };
  }
  const left = room - planned - qty;
  return {
    machine: (left * machine) / (machine + operation),
    operation: (left * operation) / (machine + operation),
    planned,
    qty,
  };
};

function RouteTable({
  sheet,
  operations,
}: {
  readonly sheet: JobSheet;
  readonly operations: Operations;
}) {
  const s = useScale();
  if (operations.length === 0) {
    return <Text style={{ fontWeight: 600 }}>{noStepsText(sheet)}</Text>;
  }
  const does = operationTexts(sheet);
  const w = routeColumns(operations, does);
  const columns: ReadonlyArray<Style> = [
    { width: s(COL.n) },
    { width: s(w.machine) },
    { width: s(w.operation) },
    { width: s(w.planned), alignItems: "flex-end" },
    { width: s(w.qty), alignItems: "flex-end" },
    { width: s(COL.good), paddingLeft: s(16) },
    { width: s(COL.initials), paddingLeft: s(12) },
  ];
  const row = (cells: ReadonlyArray<ReactNode>) =>
    cells.map((cell, i) => (
      <View key={i} style={{ justifyContent: "center", ...columns[i] }}>
        {typeof cell === "string" ? <Text>{cell}</Text> : cell}
      </View>
    ));
  const line = (
    <View style={{ height: s(16), borderBottomWidth: s(1), borderBottomColor: WRITE_LINE }} />
  );
  return (
    <View style={{ fontSize: s(ROUTE_TEXT) }}>
      <View style={{ flexDirection: "row", fontWeight: 500 }}>
        {row(["#", "Machine", "Operation", "Planned", "Qty", "Good qty", "Initials"])}
      </View>
      {operations.map((op, i) => (
        <View
          key={op.seq}
          wrap={false}
          style={{
            flexDirection: "row",
            minHeight: s(28),
            borderTopWidth: s(1),
            borderTopColor: BORDER,
          }}
        >
          {row([
            String(i + 1),
            op.outsideProcess !== null ? (
              <Text key="machine" style={{ fontWeight: 500 }}>
                Outwork: {op.outsideProcess}
              </Text>
            ) : (
              <Text key="machine">
                <Text style={{ fontFamily: MONO, fontWeight: 500 }}>{op.machineCode}</Text>
                {op.machineDescription ? ` ${op.machineDescription}` : ""}
              </Text>
            ),
            does.get(op.seq) ?? "—",
            formatDate(op.plannedOn),
            formatInteger(op.plannedQty),
            op.completedAt ? formatInteger(op.bookedQty) : line,
            op.completedAt ? `Done ${formatDate(op.completedAt)}` : line,
          ])}
        </View>
      ))}
    </View>
  );
}
