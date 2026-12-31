import { Page, Text, View } from "@react-pdf/renderer";
import {
  boardMsf,
  combinationText,
  type DocketType,
  type ItemFlag,
  inchesText,
  type JobSheet,
  partitionCutText,
  partitionSheetsFor,
  partitionWorking,
  sheetFt2Of,
  withOverage,
} from "@rl-one/domain";
import { itemNumber, lineInstructions } from "@rl-one/domain/literals";
import type { BoardLiner } from "@rl-one/domain/quoting";
import type { ReactNode } from "react";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { PdfDocument } from "@/components/pdf/kit/page";
import type { PdfStyle as Style } from "@/components/pdf/kit/theme";
import { WRAP_ANYWHERE } from "@/components/pdf/kit/wrap";
import { dieSheetFacts, dieText } from "@/components/production/die-on-sheet";
import {
  boardLiner,
  componentSource,
  docketTitle,
  fluteText,
  glueTabOnLength,
  isKit,
  isSolidBoard,
  NO_KIT_PARTS_TEXT,
  NOT_KNOWN_SHEETS_TEXT,
  noBoardText,
  noStepsText,
  operationTexts,
  orderNote,
  ourOrderText,
  restBoardText,
  sheetFluteMismatch,
} from "@/components/production/docket-facts";
import { sampleText } from "@/components/production/job-sample";
import {
  type LaminatedInner,
  laminatedInner,
  outerOperations,
} from "@/components/production/laminate-inner";
import { sheetChecks } from "@/components/production/sheet-gaps";
import { printMethodText, specFacts } from "@/components/production/spec-facts";
import { packingText } from "@/components/specs/spec-detail";
import { formatDate, formatInteger, formatNumber } from "@/lib/format";
import { inchText, scoresInches, scoresMm, sizeInches, sizeMm } from "@/lib/units";
import { PdfBarcode } from "./barcode";
import { DrawingsRow, docketFigures, type FigureSpec, innerSleeveFigures } from "./drawings";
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
  type Scale,
  scaleOf,
} from "./theme";

/**
 * The job sheet (production docket) as a PDF: the same page as
 * components/production/job-sheet-document.tsx prints from the browser, one letter page per
 * job (two for a laminated box: the outer, then its inner sleeve), every word in black, no
 * logo, the title and the barcode on one row, PRINTED across the flat blank of a printed job.
 *
 * The browser fits a docket to its page as it prints (`PrintSheet onePage`): the drawings grow
 * into half the room to spare, the write-in boxes take the rest, and a long docket prints
 * scaled down. A PDF is laid out once, so the room is found by trying (`fitDocketPage` in
 * fit.ts) and handed in as `fit`: the scale and how tall the drawings may be.
 */

/** How one docket page is fitted to its page; see fit.ts. */
export interface DocketFit {
  /** 1, or less for a docket printed scaled down to fit (CSS `zoom`). */
  readonly zoom: number;
  /** The drawings' height limit, CSS pixels: 170 plus half the room to spare, up to 260. */
  readonly figureMax: number;
}

export const DEFAULT_FIT: DocketFit = { zoom: 1, figureMax: 170 };

/** One docket to print: the job, its layout, SEE CAD, its flags, and how each page fits. */
export interface DocketInput {
  readonly sheet: JobSheet;
  readonly docket?: DocketType | undefined;
  readonly seeCad?: boolean | undefined;
  /** The item's flags, resolved from `sheet.flagIds` (Setup › Item flags). */
  readonly flags?: ReadonlyArray<ItemFlag> | undefined;
  /** Per page: the outer (and a laminated box's inner sleeve page). */
  readonly fit?: { readonly outer?: DocketFit; readonly inner?: DocketFit } | undefined;
}

/** The pages one docket prints: one, or two for a laminated box with an inner sleeve. */
export const docketPages = (input: DocketInput): ReadonlyArray<"outer" | "inner"> => {
  const docket = input.docket ?? input.sheet.docketType;
  return docket === "laminated" && laminatedInner(input.sheet) ? ["outer", "inner"] : ["outer"];
};

/** The job sheets, one docket after another (the batch print page prints several). */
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
      {dockets.map((d) => (
        <JobSheetPages key={d.sheet.woNo} input={d} />
      ))}
    </PdfDocument>
  );
}

/** One docket's pages. */
export function JobSheetPages({ input }: { readonly input: DocketInput }) {
  const docket = input.docket ?? input.sheet.docketType;
  const inner = docket === "laminated" ? laminatedInner(input.sheet) : null;
  const flags = input.flags ?? [];
  return (
    <>
      <DocketPage
        sheet={input.sheet}
        docket={docket}
        seeCad={input.seeCad ?? false}
        flags={flags}
        inner={inner}
        fit={input.fit?.outer ?? DEFAULT_FIT}
      />
      {inner && (
        <InnerSleevePage
          sheet={input.sheet}
          inner={inner}
          flags={flags}
          fit={input.fit?.inner ?? DEFAULT_FIT}
        />
      )}
    </>
  );
}

const jobNotes = (sheet: JobSheet) =>
  [
    sheet.sample
      ? `${sampleText(sheet.sample)}: for the customer's approval, not for stock.${
          sheet.sampleNotes.trim() ? ` ${sheet.sampleNotes.trim()}` : ""
        }`
      : "",
    sheet.specialRequirements.trim(),
    sheet.jobNotes.trim(),
    orderNote(sheet),
    sheet.documents.length > 0
      ? `See documents: ${sheet.documents
          .map((d) => (d.notes.trim() ? `${d.reference} (${d.notes.trim()})` : d.reference))
          .join("; ")}`
      : "",
  ].filter(Boolean);

const pageSubtitle = (sheet: JobSheet, page?: string) =>
  [page, sheet.jobSheetPrintedAt ? "Reprint" : sheet.jobSheetVoidNote ? "Replaces a void copy" : ""]
    .filter(Boolean)
    .join(" · ") || undefined;

/** `FIT_SLACK`: the browser filled 97% of the page's height, leaving room for rounding. */
export const DOCKET_FILL = 0.97;

/**
 * A probe page is this many letter pages tall, so a docket being measured never breaks onto
 * another page however long it is (fit.ts reads how far down it reaches).
 */
export const PROBE_PAGES = 4;

/**
 * The page: letter, the docket centred across and filling it top to bottom, on this page only
 * (`wrap={false}` on the docket, never on the page). A probe (fitting) is as tall as its
 * contents, on a page tall enough to hold any docket.
 */
function DocketSheet({
  fit,
  probe = false,
  children,
}: {
  readonly fit: DocketFit;
  readonly probe?: boolean | undefined;
  readonly children: ReactNode;
}) {
  const s = scaleOf(fit.zoom);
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
        {children}
      </View>
    </Page>
  );
}

/** The docket's content width in CSS pixels (7.5 in), and a box's inside (border and px-3). */
const SHEET_WIDTH = 720;
const BOX_INSIDE = SHEET_WIDTH - 2 - 24;

/** Something to check before the job runs, boxed so it is not missed. */
const checkLine = (s: Scale) => ({
  marginTop: s(4),
  borderWidth: s(2),
  borderColor: INK,
  borderRadius: s(2),
  paddingHorizontal: s(8),
  paddingVertical: s(2),
  fontSize: s(12),
  fontWeight: 700,
});

function DocketPage({
  sheet,
  docket,
  seeCad,
  flags,
  inner,
  fit,
  probe,
}: {
  readonly sheet: JobSheet;
  readonly docket: DocketType;
  readonly seeCad: boolean;
  readonly flags: ReadonlyArray<ItemFlag>;
  readonly inner: LaminatedInner | null;
  readonly fit: DocketFit;
  readonly probe?: boolean | undefined;
}) {
  const s = scaleOf(fit.zoom);
  const style = [sheet.styleNo, sheet.styleDescription].filter(Boolean).join(" ");
  const figures = docketFigures(sheet, docket, seeCad, inner);
  const flutes = sheetFluteMismatch(sheet);
  const facts = specFacts(sheet, docket, { tooling: false, hasInner: inner !== null });
  const checks = sheetChecks(sheet).join(" ");
  return (
    <DocketSheet fit={fit} probe={probe}>
      <DocketHeader
        s={s}
        sheet={sheet}
        flags={flags}
        title={inner ? "Laminated · Outer box" : timesSign(docketTitle(docket, sheet))}
        subtitle={pageSubtitle(sheet, inner ? "Page 1 of 2" : undefined)}
      />

      {checks !== "" && <Band s={s} label="Check first" note={checks} />}
      {docket !== "labour" && <ToolingBands s={s} sheet={sheet} />}
      {sheet.partition ? (
        <PartitionBand s={s} sheet={sheet} />
      ) : (
        <>
          {sheet.piecesPerBox > 1 && <TwoPieceBand s={s} sheet={sheet} />}
          {sheet.secondComponent && <SecondComponentBand s={s} sheet={sheet} />}
        </>
      )}
      {inner && <LaminatedBand s={s} side="outer" inner={inner} />}
      {sheet.kitOf && <KitPartBand s={s} kit={sheet.kitOf} />}

      <Box s={s}>
        <ProductHeading
          s={s}
          name={timesSign(sheet.description || sheet.partNo)}
          detail={[style, fluteText(sheet)].filter(Boolean).join(" · ")}
          board={sheet.board}
          kit={isKit(sheet)}
        />
        <View style={{ marginTop: s(6) }}>
          <Drawings s={s} figures={figures} fit={fit} id={`wo${sheet.woNo}-outer`} />
        </View>
        {flutes !== null && <Text style={checkLine(s)}>{`Check the flute: ${flutes}`}</Text>}
        {glueTabOnLength(sheet) && (
          <Text style={checkLine(s)}>
            Check the item: its glue tab is on a length panel. RL Packaging puts the glue tab on the
            smaller width panel.
          </Text>
        )}
        {facts.length > 0 && (
          <FactsGrid s={s}>
            {facts.map((fact) => (
              <Size
                key={fact.key}
                s={s}
                label={fact.label}
                inches={fact.value}
                mm={fact.detail}
                wide={fact.wide}
              />
            ))}
          </FactsGrid>
        )}
      </Box>

      <Notes s={s} sheet={sheet} />

      {sheet.kitComponents && sheet.kitComponents.length > 0 ? (
        <Box s={s} title="Kit components">
          <KitComponents s={s} components={sheet.kitComponents} />
        </Box>
      ) : (
        isKit(sheet) && (
          <Box s={s} title="Kit components">
            <Text style={{ fontSize: s(15), fontWeight: 700 }}>{NO_KIT_PARTS_TEXT}</Text>
          </Box>
        )
      )}

      <Box s={s} title={docket === "labour" ? "Steps" : inner ? "Outer route" : "Machine route"}>
        <RouteTable
          s={s}
          operations={outerOperations(sheet)}
          does={operationTexts(sheet)}
          none={noStepsText(sheet)}
        />
      </Box>

      <View style={{ flexGrow: 1, flexDirection: "row", gap: s(10) }}>
        {docket === "labour" && !sheet.board ? null : (
          <Box s={s} title={inner ? "Outer board" : "Board"} grow>
            <BoardBlock
              s={s}
              board={sheet.board}
              none={noBoardText(sheet)}
              unknown={sheet.gaps.includes("pieces")}
              issuedQty={sheet.issuedQty}
              overagePct={sheet.boardOveragePct}
              orders={sheet.boardOrders}
              second={sheet.secondComponent}
            />
          </Box>
        )}
        <Box s={s} title="Packing" grow>
          <PackingBlock s={s} sheet={sheet} />
        </Box>
      </View>

      <DocketFooter s={s} sheet={sheet} />
    </DocketSheet>
  );
}

function InnerSleevePage({
  sheet,
  inner,
  flags,
  fit,
  probe,
}: {
  readonly sheet: JobSheet;
  readonly inner: LaminatedInner;
  readonly flags: ReadonlyArray<ItemFlag>;
  readonly fit: DocketFit;
  readonly probe?: boolean | undefined;
}) {
  const s = scaleOf(fit.zoom);
  const sleeve = inner.sleeve;
  const blank = sleeve ? [sleeve.blankWidth16ths, sleeve.blankLength16ths] : [];
  const cross = sleeve ? sleeve.crossScores16ths : [];
  const glueTab = sleeve?.crossScores16ths[0] ?? 0;
  const { figures, sleeveMissing } = innerSleeveFigures(sheet, inner);
  return (
    <DocketSheet fit={fit} probe={probe}>
      <DocketHeader
        s={s}
        sheet={sheet}
        flags={flags}
        title="Laminated · Inner sleeve"
        subtitle={pageSubtitle(sheet, "Page 2 of 2")}
      />

      <LaminatedBand s={s} side="inner" inner={inner} />

      <Box s={s}>
        <ProductHeading
          s={s}
          name={timesSign(`Inner sleeve for ${sheet.description || sheet.partNo}`)}
          detail={[
            "Sleeve",
            inner.board?.fluteCode && `${inner.board.fluteCode} flute`,
            inner.piecesPerBox > 1 && `${inner.piecesPerBox} a box`,
          ]
            .filter(Boolean)
            .join(" · ")}
          board={inner.board}
        />
        <View style={{ marginTop: s(6) }}>
          <Drawings s={s} figures={figures} fit={fit} id={`wo${sheet.woNo}-inner`}>
            {sleeveMissing && (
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
                <Text style={{ fontSize: s(13), fontWeight: 600 }}>
                  No sleeve drawing: the outer box has no flap, depth and flap mill scores, or its
                  cross scores do not add up to its blank length. Fix the item's scores before
                  making the sleeve.
                </Text>
              </View>
            )}
          </Drawings>
        </View>
        {sleeve && (
          <FactsGrid s={s} topGap={8}>
            <Size s={s} label="Blank (H × L)" inches={sizeInches(blank)} mm={sizeMm(blank)} />
            <Size
              s={s}
              label="Cross scores (glue tab, panels)"
              wide
              inches={scoresInches(cross)}
              mm={scoresMm(cross)}
            />
            <Size s={s} label="Glue tab" inches={glueTab > 0 ? `${inchText(glueTab)}″` : "None"} />
            {inner.ownSize ? (
              <Size
                s={s}
                label="Its own size, mirrored"
                inches="Not the outer's blank: cut to this size, glue tab on the left"
                wide
              />
            ) : (
              <Size
                s={s}
                label="Same as the outer, mirrored"
                inches="Blank length and every cross score, glue tab on the left"
                wide
              />
            )}
            <Size
              s={s}
              label="No flaps"
              inches={inner.ownSize ? "Body only" : "Body only, as tall as the outer's depth"}
              wide
            />
          </FactsGrid>
        )}
      </Box>

      <Notes s={s} sheet={sheet} />

      <Box s={s} title="Inner route">
        <RouteTable
          s={s}
          operations={inner.operations}
          does={operationTexts(sheet)}
          none={noStepsText(sheet)}
        />
      </Box>

      <View style={{ flexGrow: 1, flexDirection: "row", gap: s(10) }}>
        <Box s={s} title="Inner board" grow>
          <BoardBlock s={s} board={inner.board} />
        </Box>
        <Box s={s} title="Next: the laminator" grow>
          <View style={{ flexGrow: 1, gap: s(6) }}>
            <Text style={{ fontWeight: 500 }}>
              Laminate onto the back of the outer (page 1), glue tab over its glue tab and scores
              lined up with its cross scores.
            </Text>
            <WriteBox s={s} />
            <View style={{ flexDirection: "row", gap: s(8), fontSize: s(11) }}>
              <WriteIn s={s} label="Sleeves made" />
              <WriteIn s={s} label="Checked" />
            </View>
          </View>
        </Box>
      </View>

      <DocketFooter s={s} sheet={sheet} />
    </DocketSheet>
  );
}

/**
 * One docket page alone, for fitting it (fit.ts): as tall as its contents, on a page tall
 * enough for any docket, so its height can be read back.
 */
export function DocketProbe({
  input,
  page,
  fit,
  onLayout,
}: {
  readonly input: DocketInput;
  readonly page: "outer" | "inner";
  readonly fit: DocketFit;
  readonly onLayout: OnLayout;
}) {
  const probe = true;
  const docket = input.docket ?? input.sheet.docketType;
  const inner = docket === "laminated" ? laminatedInner(input.sheet) : null;
  const flags = input.flags ?? [];
  return (
    <PdfDocument title="Job sheet" onLayout={onLayout}>
      {page === "inner" && inner ? (
        <InnerSleevePage sheet={input.sheet} inner={inner} flags={flags} fit={fit} probe={probe} />
      ) : (
        <DocketPage
          sheet={input.sheet}
          docket={docket}
          seeCad={input.seeCad ?? false}
          flags={flags}
          inner={inner}
          fit={fit}
          probe={probe}
        />
      )}
    </PdfDocument>
  );
}

function Drawings({
  s,
  figures,
  fit,
  id,
  children,
}: {
  readonly s: Scale;
  readonly figures: ReadonlyArray<FigureSpec>;
  readonly fit: DocketFit;
  readonly id: string;
  readonly children?: ReactNode;
}) {
  return (
    <DrawingsRow figures={figures} width={BOX_INSIDE} maxHeight={fit.figureMax} idPrefix={id} s={s}>
      {children}
    </DrawingsRow>
  );
}

/** The docket's title and barcode on one row (no logo), then the job's facts. */
function DocketHeader({
  s,
  sheet,
  flags,
  title,
  subtitle,
}: {
  readonly s: Scale;
  readonly sheet: JobSheet;
  readonly flags: ReadonlyArray<ItemFlag>;
  readonly title: string;
  readonly subtitle: string | undefined;
}) {
  const specRef = sheet.specNo !== null ? itemNumber(sheet.specNo, sheet.versionNo) : "";
  const instructions = lineInstructions(sheet);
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
            {sheet.rush ? "Rush · " : ""}
            {title}
            {sheet.sample ? ` · ${sampleText(sheet.sample)}` : ""}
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
          <Fact s={s} label="Customer" size="xl" grow lines={2}>
            <Text>
              {sheet.customerName ?? "Stock job"}
              {sheet.customerCode && (
                <Text style={{ fontFamily: MONO, fontSize: s(16), fontWeight: 400 }}>
                  {"  "}
                  {sheet.customerCode}
                </Text>
              )}
            </Text>
          </Fact>
          <Fact s={s} label="Customer PO" size="xl" lines={2} maxWidth="45%" anywhere>
            <Text>{sheet.customerPo || "—"}</Text>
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
          <Fact s={s} label="Job no." size="lg" mono>
            <Text>{sheet.woNo}</Text>
          </Fact>
          <Fact s={s} label="Quantity" size="lg">
            <Text>{formatInteger(sheet.quantity)}</Text>
          </Fact>
          <Fact s={s} label="Due" size="lg">
            <Text>{formatDate(sheet.dueOn)}</Text>
          </Fact>
          <Fact s={s} label="Item" mono>
            <Text>{specRef || sheet.partNo}</Text>
          </Fact>
          <Fact s={s} label="Our order" mono>
            <Text>{ourOrderText(sheet)}</Text>
          </Fact>
          <Fact s={s} label="Customer ref" grow>
            <Text>{sheet.customerRef || "—"}</Text>
          </Fact>
        </View>
      </View>
    </>
  );
}

function ProductHeading({
  s,
  name,
  detail,
  board,
  kit = false,
}: {
  readonly s: Scale;
  readonly name: string;
  readonly detail: string;
  readonly board: JobSheet["board"];
  readonly kit?: boolean;
}) {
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
        {name}
      </Text>
      <Text style={{ flexShrink: 0, maxWidth: "45%", paddingBottom: s(2), textAlign: "right" }}>
        {detail}
        {!kit && detail !== "" ? " · " : ""}
        {!kit && <Text style={{ fontWeight: 600 }}>{linerTagText(board)}</Text>}
      </Text>
    </View>
  );
}

function Notes({ s, sheet }: { readonly s: Scale; readonly sheet: JobSheet }) {
  const notes = jobNotes(sheet);
  if (notes.length === 0) return null;
  return (
    <Box s={s} title="Notes" tone="warning">
      {notes.map((n, i) => (
        <Text key={i}>{n}</Text>
      ))}
    </Box>
  );
}

function DocketFooter({ s, sheet }: { readonly s: Scale; readonly sheet: JobSheet }) {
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
      <Text style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0 }}>
        Job {sheet.woNo} · raised {formatDate(sheet.createdAt)}
        {sheet.jobSheetPrintedAt ? ` · first printed ${formatDate(sheet.jobSheetPrintedAt)}` : ""}
        {sheet.jobSheetVoidNote ? ` · Replaces the earlier copy. ${sheet.jobSheetVoidNote}` : ""}
      </Text>
      <SixteenthsChart s={s} />
    </View>
  );
}

const SIXTEENTHS = Array.from({ length: 15 }, (_, i) => {
  let num = i + 1;
  let den = 16;
  while (num % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  return { fraction: `${num}/${den}`, decimal: String((i + 1) / 16).replace(/^0/, "") };
});

/** Sixteenths of an inch as decimals, tiny, for reading a tape against the docket's inches. */
function SixteenthsChart({ s }: { readonly s: Scale }) {
  return (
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
  );
}

function LaminatedBand({
  s,
  side,
  inner,
}: {
  readonly s: Scale;
  readonly side: "outer" | "inner";
  readonly inner: LaminatedInner;
}) {
  const note =
    "The sleeve is drawn mirrored, as it lies on the back of the outer: glue tab over glue tab, scores lined up, so the laminated blank still folds as a box.";
  const board = !inner.board
    ? "Not on the item"
    : inner.board.source === "stock"
      ? `Stock sheet ${inner.board.partNo ?? ""}`.trim()
      : "Sheets ordered for the job";
  return side === "outer" ? (
    <Band s={s} label="Laminated" note={note}>
      <BandFact s={s} label="Inner">
        Sleeve · page 2
      </BandFact>
    </Band>
  ) : (
    <Band s={s} label="Laminated" note={note}>
      <BandFact s={s} label="This page">
        Inner sleeve
      </BandFact>
      <BandFact s={s} label="Board">
        {board}
      </BandFact>
    </Band>
  );
}

function Box({
  s,
  title,
  tone,
  grow,
  children,
}: {
  readonly s: Scale;
  readonly title?: string;
  readonly tone?: "warning";
  readonly grow?: boolean;
  readonly children: ReactNode;
}) {
  const warning = tone === "warning";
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
      {title && <SectionHeading s={s}>{title}</SectionHeading>}
      {children}
    </View>
  );
}

function SectionHeading({ s, children }: { readonly s: Scale; readonly children: string }) {
  return (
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
      {children}
    </Text>
  );
}

function Fact({
  s,
  label,
  size,
  mono,
  grow,
  lines = 1,
  maxWidth,
  anywhere,
  children,
}: {
  readonly s: Scale;
  readonly label: string;
  readonly size?: "lg" | "xl";
  readonly mono?: boolean;
  readonly grow?: boolean;
  /** Lines it may wrap to before it is cut short. */
  readonly lines?: number;
  /** As much of the row as it may take, so a long one leaves the rest room. */
  readonly maxWidth?: string;
  /** Breaks a long run with no space in it (a pasted PO), which would run off the page. */
  readonly anywhere?: boolean;
  readonly children: ReactNode;
}) {
  const value: Style =
    size === "lg"
      ? { fontSize: s(16), lineHeight: 1.5, fontWeight: 600 }
      : size === "xl"
        ? { fontSize: s(20), lineHeight: 1.25, fontWeight: 700 }
        : { fontWeight: 500 };
  return (
    <View
      style={{
        ...(grow ? { flexGrow: 1, flexShrink: 1, flexBasis: 0 } : { flexShrink: 0 }),
        ...(maxWidth ? { maxWidth } : {}),
      }}
    >
      <Text style={{ fontSize: s(10.5) }}>{label}</Text>
      {/* Cut short with an ellipsis past its lines. */}
      <Text
        {...(anywhere ? WRAP_ANYWHERE : {})}
        style={{
          ...value,
          ...(mono ? { fontFamily: MONO } : {}),
          maxLines: lines,
          textOverflow: "ellipsis",
        }}
      >
        {children}
      </Text>
    </View>
  );
}

/** The spec facts' grid: four columns, a long run of scores taking two. */
function FactsGrid({
  s,
  topGap = 8,
  children,
}: {
  readonly s: Scale;
  readonly topGap?: number;
  readonly children: ReactNode;
}) {
  return (
    <View
      style={{
        marginTop: s(topGap),
        borderTopWidth: s(1),
        borderTopColor: BORDER,
        paddingTop: s(6),
        flexDirection: "row",
        flexWrap: "wrap",
        columnGap: s(16),
        rowGap: s(6),
      }}
    >
      {children}
    </View>
  );
}

/** A quarter of the facts grid, less its gaps; `wide` takes two quarters and the gap between. */
const factWidth = (wide: boolean | undefined) => {
  const col = (BOX_INSIDE - 3 * 16) / 4;
  return wide ? 2 * col + 16 : col;
};

function Size({
  s,
  label,
  inches,
  mm,
  wide,
}: {
  readonly s: Scale;
  readonly label: string;
  readonly inches: string;
  readonly mm?: string | undefined;
  readonly wide?: boolean | undefined;
}) {
  return (
    <View style={{ width: s(factWidth(wide)) }}>
      <Text style={{ fontSize: s(10.5) }}>{label}</Text>
      <Text style={{ fontWeight: 500 }}>{inches || "—"}</Text>
      {mm ? <Text style={{ fontSize: s(10.5) }}>{mm}</Text> : null}
    </View>
  );
}

function ToolingBands({ s, sheet }: { readonly s: Scale; readonly sheet: JobSheet }) {
  if (!sheet.dieCut && !sheet.printed) return null;
  return (
    <View style={{ gap: s(6) }}>
      {sheet.dieCut && (
        <Band s={s} label="Die cut">
          <BandFact s={s} label="Die" missing={!sheet.dieRef}>
            {dieText(sheet) || "Die ref not on the item"}
          </BandFact>
          <BandFact s={s} label="Kept at" missing={sheet.dieLocation === null}>
            {sheet.dieLocation ?? "Location not recorded"}
          </BandFact>
          {dieSheetFacts(sheet).map((fact) => (
            <BandFact key={fact.label} s={s} label={fact.label} missing={fact.value === null}>
              {fact.value ?? fact.missing ?? ""}
            </BandFact>
          ))}
        </Band>
      )}
      {sheet.printed && (
        <Band
          s={s}
          label="Printed"
          note={`See the CAD for the print. Check the ${
            sheet.crossScores16ths.length > 0 || sheet.millScores16ths.length > 0
              ? "scores"
              : "blank size"
          } match the CAD before running or the print won't line up.`}
        >
          <BandFact s={s} label="Plate" missing={!sheet.printRef}>
            {sheet.printRef || "Plate ref not on the item"}
          </BandFact>
          <BandFact s={s} label="Kept at" missing={sheet.plateLocation === null}>
            {sheet.plateLocation ?? "Location not recorded"}
          </BandFact>
          <BandFact s={s} label={printMethodText(sheet)}>
            {sheet.colours.join(", ") || "Colours not on the item"}
          </BandFact>
        </Band>
      )}
    </View>
  );
}

function TwoPieceBand({ s, sheet }: { readonly s: Scale; readonly sheet: JobSheet }) {
  return (
    <Band
      s={s}
      label="Two piece"
      note={`Each box is ${sheet.piecesPerBox} of the piece drawn below, glued at the corners.`}
    >
      <BandFact s={s} label="Pieces per box">
        {String(sheet.piecesPerBox)}
      </BandFact>
      <BandFact s={s} label="Pieces to make">
        {formatInteger(sheet.quantity * sheet.piecesPerBox)}
      </BandFact>
      <BandFact s={s} label="Boxes">
        {formatInteger(sheet.quantity)}
      </BandFact>
    </Band>
  );
}

function PartitionBand({ s, sheet }: { readonly s: Scale; readonly sheet: JobSheet }) {
  const p = sheet.partition!;
  const sheets = partitionSheetsFor(p, sheet.quantity);
  const inches = (w: number, l: number) => `${inchesText(w)} × ${inchesText(l)}″`;
  return (
    <Band
      s={s}
      label="Partition"
      note={[`${p.cells} · ${partitionCutText(p)}`, ...partitionWorking(p, sheet.quantity)]
        .map((text) => `${text}.`)
        .join(" ")}
    >
      {p.pieces.map((x) => (
        <BandFact key={x.key} s={s} label={`${x.label} (H × L)`}>
          {`${x.perUnit} × ${inches(x.heightIn, x.lengthIn)} · ${formatInteger(sheet.quantity * x.perUnit)}`}
        </BandFact>
      ))}
      {sheets.map(({ sheet: sh, sheets: n }) => (
        <BandFact key={sh.key} s={s} label={`${sh.label} sheet (W × L)`}>
          {`${inches(sh.widthIn, sh.lengthIn)} · ${sh.up} up · ${formatInteger(n)} sheets${
            sh.dieWidthIn !== null && sh.dieLengthIn !== null
              ? ` · die ${inches(sh.dieWidthIn, sh.dieLengthIn)}`
              : ""
          }`}
        </BandFact>
      ))}
    </Band>
  );
}

function SecondComponentBand({ s, sheet }: { readonly s: Scale; readonly sheet: JobSheet }) {
  const second = sheet.secondComponent!;
  const blank = [second.blankWidth16ths, second.blankLength16ths];
  const sheetSize = [second.sheetDeckle16ths, second.sheetChop16ths];
  return (
    <Band
      s={s}
      label="Component 2"
      note={`Each box also takes ${second.piecesPerBox} of this blank, cut from its own sheets.`}
    >
      <BandFact s={s} label="Blank (W × L)">
        {sizeInches(blank)}
      </BandFact>
      <BandFact s={s} label="Number out (W × L)">
        {`${second.numberOutDeckle} × ${second.numberOutChop}`}
      </BandFact>
      <BandFact s={s} label="Sheet (W × L)">
        {sizeInches(sheetSize)}
      </BandFact>
      <BandFact s={s} label="Pieces to make">
        {formatInteger(sheet.quantity * second.piecesPerBox)}
      </BandFact>
      <BandFact s={s} label="Sheets">
        {formatInteger(second.sheetsRequired)}
      </BandFact>
      <BandFact s={s} label="MSF">
        {msfText(second.msf)}
      </BandFact>
    </Band>
  );
}

/** A bold band under the heading: a black label down the left, the facts beside it. */
function Band({
  s,
  label,
  note,
  children,
}: {
  readonly s: Scale;
  readonly label: string;
  readonly note?: string;
  readonly children?: ReactNode;
}) {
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
            fontSize: s(label.length > 8 ? 15 : 18),
            letterSpacing: s((label.length > 8 ? 15 : 18) * 0.08),
            textTransform: "uppercase",
          }}
        >
          {label}
        </Text>
      </View>
      <View style={{ flexGrow: 1, flexShrink: 1, paddingHorizontal: s(12), paddingVertical: s(4) }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: s(32), rowGap: s(4) }}>
          {children}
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

function BandFact({
  s,
  label,
  missing = false,
  children,
}: {
  readonly s: Scale;
  readonly label: string;
  /** Not on the item: in italics, as the web docket's `Missing`. */
  readonly missing?: boolean;
  readonly children: string;
}) {
  return (
    <View>
      <Text style={{ fontSize: s(10.5) }}>{label}</Text>
      <Text
        style={{
          fontSize: s(15),
          lineHeight: 1.4,
          fontWeight: missing ? 600 : 700,
          ...(missing ? { transform: "skewX(-10deg)" } : {}),
        }}
      >
        {children}
      </Text>
    </View>
  );
}

function BoardBlock({
  s,
  board,
  none = "No board on the item.",
  unknown = false,
  issuedQty = 0,
  overagePct = 0,
  orders = [],
  second = null,
}: {
  readonly s: Scale;
  readonly board: JobSheet["board"];
  /** What it says with no board on the item. */
  readonly none?: string;
  /** A partition with no pieces on file: its sheets can't be worked out. */
  readonly unknown?: boolean;
  readonly issuedQty?: number;
  readonly overagePct?: number;
  readonly orders?: JobSheet["boardOrders"];
  readonly second?: JobSheet["secondComponent"];
}) {
  if (!board) return <Text>{none}</Text>;
  // Sheets someone chose for the job (a board decision) are known, pieces or no pieces.
  const notKnown = unknown && board.sheetsRequired === 0;
  const size = [board.sheetDeckle16ths, board.sheetChop16ths];
  const rows: Array<readonly [string, ReactNode]> = [
    ["Grade", `${board.grade}${board.fluteCode ? ` · ${board.fluteCode} flute` : ""}`],
  ];
  if (board.boardCombination) {
    rows.push(["Combination", combinationText(board.boardCombination)]);
  }
  if (!isSolidBoard(board)) {
    rows.push([
      "Liner",
      <Text
        key="liner"
        style={{ fontWeight: 800, letterSpacing: s(12 * 0.06), textTransform: "uppercase" }}
      >
        {linerText[boardLiner(board) ?? "kraft"]}
      </Text>,
    ]);
  }
  rows.push([
    board.source === "stock" ? "Stock sheet" : "From",
    board.source === "stock"
      ? (board.partNo ?? "—")
      : (board.supplierName ?? board.supplierCode ?? "—"),
  ]);
  rows.push([
    board.orderSheet ? "Press sheet (W × L)" : "Sheet (W × L)",
    board.sheetDeckle16ths > 0 ? sizeInches(size) : "—",
  ]);
  rows.push([
    board.orderSheet ? "Press sheets" : "Sheets needed",
    notKnown ? (
      NOT_KNOWN_SHEETS_TEXT
    ) : (
      <Text key="sheets">
        {formatInteger(board.sheetsRequired)}
        {board.numberUp > 1 && !unknown && (
          <Text style={{ fontWeight: 400 }}> ({board.numberUp} out)</Text>
        )}
      </Text>
    ),
  ]);
  if (board.rest) rows.push(["And its own board", restBoardText(board.rest)]);
  if (board.orderSheet) {
    rows.push([
      "Order sheet (W × L)",
      <Text key="order-sheet">
        {sizeInches([board.orderSheet.sheetDeckle16ths, board.orderSheet.sheetChop16ths])}
        <Text style={{ fontWeight: 400 }}>
          {" "}
          ({board.orderSheet.across} × {board.orderSheet.along} press sheets)
        </Text>
      </Text>,
    ]);
    rows.push([
      "Order sheets",
      <Text key="order-sheets">
        {formatInteger(board.orderSheet.sheets)}
        <Text style={{ fontWeight: 400 }}>, cut down first</Text>
      </Text>,
    ]);
  }
  if (!notKnown) rows.push(["MSF", msfText(board.msf)]);
  if (second) rows.push(["MSF with comp. 2", msfText(board.msf + second.msf)]);
  if (board.source === "stock" && overagePct > 0 && !notKnown) {
    rows.push([
      "To issue",
      <Text key="issue">
        {formatInteger(
          withOverage(
            board.sheetsRequired + (board.rest?.sheets ?? 0) + (second?.sheetsRequired ?? 0),
            overagePct,
          ),
        )}
        <Text style={{ fontWeight: 400 }}> (+{overagePct}% at issue)</Text>
      </Text>,
    ]);
  }
  if (issuedQty !== 0) rows.push(["Issued", formatInteger(issuedQty)]);
  return (
    <View style={{ flexGrow: 1, gap: s(6) }}>
      <Rows s={s} rows={rows} />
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
        <Text style={{ fontSize: s(10.5) }}>Sheets received</Text>
      </View>
      {orders.map((o) => (
        <Text key={`${o.poNo}-${o.lineNo}`} style={{ fontSize: s(11) }}>
          <Text style={{ fontFamily: MONO }}>PO {o.poNo}</Text> · {formatInteger(o.quantity)}
          {o.sheetDeckle16ths !== null && o.sheetChop16ths !== null && o.sheetDeckle16ths > 0
            ? ` (${msfText(boardMsf(o.quantity, sheetFt2Of(o.sheetDeckle16ths, o.sheetChop16ths)))})`
            : ""}{" "}
          due {formatDate(o.dueOn)}
          {o.receivedQty > 0 ? ` · ${formatInteger(o.receivedQty)} in` : ""}
        </Text>
      ))}
    </View>
  );
}

const msfText = (msf: number) => `${formatNumber(msf)} MSF`;

function PackingBlock({ s, sheet }: { readonly s: Scale; readonly sheet: JobSheet }) {
  const pallets = sheet.palletQty > 0 ? Math.ceil(sheet.quantity / sheet.palletQty) : null;
  const packing = packingText({ ...sheet.packing, palletQtyFixed: false });
  const rows: Array<readonly [string, ReactNode]> = [
    [
      "Pallet",
      <Text key="pallet">
        {sheet.palletTypeDescription || sheet.palletTypeCode || "—"}
        {pallets !== null && (
          <Text style={{ fontWeight: 400 }}>
            {" "}
            · {pallets} of {formatInteger(sheet.palletQty)}
            {sheet.packing.palletQtyFixed ? " (fixed)" : ""}
          </Text>
        )}
      </Text>,
    ],
  ];
  if (packing !== "") rows.push(["Packing", packing]);
  if (sheet.bundled) {
    rows.push([
      "Bundles",
      sheet.bundleQty > 0 ? `${formatInteger(sheet.bundleQty)} each` : "Bundled",
    ]);
  }
  return (
    <View style={{ flexGrow: 1, gap: s(6) }}>
      <Rows s={s} rows={rows} />
      <WriteBox s={s} />
      <View style={{ flexDirection: "row", gap: s(8), fontSize: s(11) }}>
        <WriteIn s={s} label="Total" />
        <WriteIn s={s} label="Checked" />
      </View>
    </View>
  );
}

/** Label and value rows (`grid-cols-[auto_1fr]`): the labels' column as wide as the widest. */
function Rows({
  s,
  rows,
}: {
  readonly s: Scale;
  readonly rows: ReadonlyArray<readonly [string, ReactNode]>;
}) {
  const labelWidth = Math.max(...rows.map(([l]) => measure(l, 12))) + 1;
  return (
    <View style={{ gap: s(2) }}>
      {rows.map(([label, value]) => (
        <View key={label} style={{ flexDirection: "row", gap: s(12) }}>
          <Text style={{ width: s(labelWidth) }}>{label}</Text>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, fontWeight: 500 }}>
            {typeof value === "string" ? <Text>{value}</Text> : value}
          </View>
        </View>
      ))}
    </View>
  );
}

const linerText: Record<BoardLiner, string> = {
  kraft: "Kraft",
  white: "White",
  coated: "Coated white",
};

const linerTagText = (board: JobSheet["board"]) => {
  const liner = boardLiner(board);
  if (liner === null || board === null) return "Kraft or white not on the item";
  return isSolidBoard(board) ? board.grade : linerText[liner];
};

/** Room for the floor to write in by hand. */
function WriteBox({ s }: { readonly s: Scale }) {
  return (
    <View
      style={{
        flexGrow: 1,
        minHeight: s(64),
        borderWidth: s(1),
        borderColor: BORDER,
        borderRadius: s(2),
      }}
    />
  );
}

const WRITE_LINE = "#7a7672";

function WriteIn({ s, label }: { readonly s: Scale; readonly label: string }) {
  return (
    <View
      style={{ flexGrow: 1, flexBasis: 0, flexDirection: "row", alignItems: "flex-end", gap: s(4) }}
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
  );
}

/** The route's fixed columns, CSS pixels (`w-5`, `w-24`). */
const COL = { n: 20, good: 96, initials: 96 } as const;

const ROUTE_TEXT = 11.5;
/** JetBrains Mono sets every character 0.6 em wide. */
const monoWidth = (text: string, size: number) => text.length * 0.6 * size;

/**
 * The route's other columns as the browser's automatic table layout sizes them: each its widest
 * cell, then the row's room to spare shared in proportion; when they are too wide together, the
 * dates and quantities keep theirs and the machine and operation share what is left.
 */
const routeColumns = (operations: JobSheet["operations"], does: ReadonlyMap<number, string>) => {
  const widest = (cells: ReadonlyArray<number>) => Math.max(...cells);
  const header = (t: string) => measure(t, ROUTE_TEXT, 500);
  const machine = widest([
    header("Machine"),
    ...operations.map((op) =>
      op.outsideProcess !== null
        ? measure(`Outwork: ${op.outsideProcess}`, ROUTE_TEXT, 500)
        : monoWidth(op.machineCode, ROUTE_TEXT) +
          (op.machineDescription ? measure(` ${op.machineDescription}`, ROUTE_TEXT) : 0),
    ),
  ]);
  const operation = widest([
    header("Operation"),
    ...operations.map((op) => measure(does.get(op.seq) ?? "—", ROUTE_TEXT)),
  ]);
  const planned = widest([
    header("Planned"),
    ...operations.map((op) => measure(formatDate(op.plannedOn), ROUTE_TEXT)),
  ]);
  const qty = widest([
    header("Qty"),
    ...operations.map((op) => measure(formatInteger(op.plannedQty), ROUTE_TEXT)),
  ]);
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

/** KIT PART under a component's heading: the kit it goes into and when that is due. */
function KitPartBand({
  s,
  kit,
}: {
  readonly s: Scale;
  readonly kit: NonNullable<JobSheet["kitOf"]>;
}) {
  return (
    <Band s={s} label="Kit part" note={`Goes into ${timesSign(kit.description || kit.partNo)}.`}>
      <BandFact s={s} label="Kit job">
        {String(kit.woNo)}
      </BandFact>
      <BandFact s={s} label="Kit">
        {kit.partNo}
      </BandFact>
      <BandFact s={s} label="Kits">
        {formatInteger(kit.quantity)}
      </BandFact>
      <BandFact s={s} label="Kit due">
        {formatDate(kit.dueOn)}
      </BandFact>
    </Band>
  );
}

/** What goes into each kit, how many the job needs, and where they come from. */
function KitComponents({
  s,
  components,
}: {
  readonly s: Scale;
  readonly components: NonNullable<JobSheet["kitComponents"]>;
}) {
  const row = (
    key: string,
    cells: readonly [ReactNode, string, string, string, string],
    style: Style,
  ) => (
    <View key={key} wrap={false} style={{ flexDirection: "row", gap: s(10), ...style }}>
      <Text style={{ width: s(130) }}>{cells[0]}</Text>
      <Text style={{ flex: 1 }}>{cells[1]}</Text>
      <Text style={{ width: s(48), textAlign: "right" }}>{cells[2]}</Text>
      <Text style={{ width: s(60), textAlign: "right" }}>{cells[3]}</Text>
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

function RouteTable({
  s,
  operations,
  does,
  none,
}: {
  readonly s: Scale;
  readonly operations: JobSheet["operations"];
  /** `operationTexts` of the sheet. */
  readonly does: ReadonlyMap<number, string>;
  /** What it says with no steps. */
  readonly none: string;
}) {
  if (operations.length === 0) return <Text style={{ fontWeight: 600 }}>{none}</Text>;
  const cell = (style: Style, children: ReactNode, key?: string) => (
    <View key={key} style={{ justifyContent: "center", ...style }}>
      {typeof children === "string" ? <Text>{children}</Text> : children}
    </View>
  );
  const line = (
    <View style={{ height: s(16), borderBottomWidth: s(1), borderBottomColor: WRITE_LINE }} />
  );
  const w = routeColumns(operations, does);
  const cols = {
    n: { width: s(COL.n) },
    machine: { width: s(w.machine) },
    op: { width: s(w.operation) },
    planned: { width: s(w.planned), alignItems: "flex-end" as const },
    qty: { width: s(w.qty), alignItems: "flex-end" as const },
    good: { width: s(COL.good), paddingLeft: s(16) },
    initials: { width: s(COL.initials), paddingLeft: s(12) },
  };
  return (
    <View style={{ fontSize: s(ROUTE_TEXT) }}>
      <View style={{ flexDirection: "row", fontWeight: 500 }}>
        {cell(cols.n, "#")}
        {cell(cols.machine, "Machine")}
        {cell(cols.op, "Operation")}
        {cell(cols.planned, "Planned")}
        {cell(cols.qty, "Qty")}
        {cell(cols.good, "Good qty")}
        {cell(cols.initials, "Initials")}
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
          {cell(cols.n, String(i + 1))}
          {cell(
            cols.machine,
            op.outsideProcess !== null ? (
              <Text style={{ fontWeight: 500 }}>Outwork: {op.outsideProcess}</Text>
            ) : (
              <Text>
                <Text style={{ fontFamily: MONO, fontWeight: 500 }}>{op.machineCode}</Text>
                {op.machineDescription ? ` ${op.machineDescription}` : ""}
              </Text>
            ),
          )}
          {cell(cols.op, does.get(op.seq) ?? "—")}
          {cell(cols.planned, formatDate(op.plannedOn))}
          {cell(cols.qty, formatInteger(op.plannedQty))}
          {op.completedAt ? (
            <>
              {cell(cols.good, formatInteger(op.bookedQty))}
              {cell(cols.initials, `Done ${formatDate(op.completedAt)}`)}
            </>
          ) : (
            <>
              {cell(cols.good, line)}
              {cell(cols.initials, line)}
            </>
          )}
        </View>
      ))}
    </View>
  );
}
