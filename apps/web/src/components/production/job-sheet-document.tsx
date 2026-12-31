import {
  boardMsf,
  combinationText,
  type DocketType,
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
import { ItemFlags } from "@/components/item-flags";
import { Barcode, PrintSheet, SectionHeading } from "@/components/print/print-page";
import { dieSheetFacts, dieText } from "@/components/production/die-on-sheet";
import { DocketDrawings, InnerSleeveDrawings } from "@/components/production/docket-drawings";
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
import { cn } from "@/lib/utils";
import { sampleText } from "./job-sample";

/**
 * The job sheet (production docket) the floor works from, one letter page per job and never
 * more (a long one prints scaled down to fit). It
 * carries what the operators need and nothing else: the job, quantity and due date; a
 * drawing of the product and the blank it is made from, to scale; the sizes and scores the
 * machines are set to; the board; the route with write-ins for good quantity and initials;
 * packing with pallet tallies; and the notes, only when there are any. Addresses, set-up
 * times and run speeds stay on screen. Every size shows inches and millimetres.
 *
 * Each docket shows what its job needs: a box its finished shape and slotted blank, a pad
 * or die cut its piece and how many come off the sheet, a partition its slotted strip, a
 * laminated box two pages (the outer box with its inner sleeve hatched on the back, then the
 * sleeve flat with its own board and steps), and a labour (hand work) job its steps rather
 * than the board.
 *
 * A die-cut or printed job cannot be missed: the title says die cut, and a bold band under
 * the heading names the die or plate and where it is kept. A printed job is told to take the
 * print from the CAD and to check the scores against it, or the print will not line up. A
 * die cut with a finished size, or several out, has its finished and sheet size in its band and
 * the die drawn on its sheet; one without has its 0.5″ perimeter all round instead. Every docket
 * says whether the board is kraft or white, beside the product and on the board.
 *
 * The page is filled top to bottom: the drawings grow into room to spare, and the write-in
 * boxes (sheets received, pallet counts) take the rest.
 */

export {
  docketLabel,
  docketTitle,
  docketTypes,
  glueTabOnLength,
} from "@/components/production/docket-facts";

/**
 * On paper, everything prints in solid black: a laser printer dithers grey text and brown
 * line work into dots, which reads as blurry. The board tints of the drawings stay; the notes'
 * tint does not (it is grey on a laser), so they print as black text in a black border.
 */
const JOB_SHEET_PRINT_CSS = `
@media print {
  .job-sheet { --muted-foreground: #000; --foreground: #000; --card-foreground: #000; }
  .job-sheet :not(.docket-band-label) { color: #000 !important; }
  .job-sheet svg text, .job-sheet svg tspan { fill: #000 !important; }
  .job-sheet svg [stroke="#2b2621"] { stroke: #000; }
  .job-sheet .border-warning { border-color: #000; border-width: 2px; }
  .job-sheet .bg-warning-soft { background: none !important; }
}
`;

export function JobSheetDocument({
  sheet,
  docket = sheet.docketType,
  seeCad = false,
}: {
  readonly sheet: JobSheet;
  readonly docket?: DocketType;
  /** SEE CAD in place of the drawing of the finished box or tray. */
  readonly seeCad?: boolean;
}) {
  // A laminated box prints two pages: the outer box, and the inner sleeve glued to it.
  const inner = docket === "laminated" ? laminatedInner(sheet) : null;
  if (!inner) return <DocketPage sheet={sheet} docket={docket} seeCad={seeCad} />;
  return (
    <>
      <DocketPage sheet={sheet} docket={docket} seeCad={seeCad} inner={inner} />
      <div className="print-page-break" />
      <InnerSleevePage sheet={sheet} inner={inner} />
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
    // The spec's documents marked "remind on job sheet" (PCKt001g), on one line so the sheet
    // still fits its page.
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

/** One docket page; a laminated box's outer when `inner` is given. */
function DocketPage({
  sheet,
  docket,
  seeCad,
  inner,
}: {
  readonly sheet: JobSheet;
  readonly docket: DocketType;
  readonly seeCad: boolean;
  readonly inner?: LaminatedInner;
}) {
  const style = [sheet.styleNo, sheet.styleDescription].filter(Boolean).join(" ");
  const flutes = sheetFluteMismatch(sheet);
  const checks = sheetChecks(sheet).join(" ");
  return (
    <PrintSheet
      label={`Job sheet ${sheet.woNo}`}
      className="job-sheet space-y-2 text-[12px]"
      onePage
    >
      <style>{JOB_SHEET_PRINT_CSS}</style>
      <DocketHeader
        sheet={sheet}
        title={inner ? "Laminated · Outer box" : docketTitle(docket, sheet)}
        subtitle={pageSubtitle(sheet, inner ? "Page 1 of 2" : undefined)}
      />

      {checks !== "" && <Band label="Check first" note={checks} />}
      {docket !== "labour" && <ToolingBands sheet={sheet} />}
      {sheet.partition ? (
        <PartitionBand sheet={sheet} />
      ) : (
        <>
          {sheet.piecesPerBox > 1 && <TwoPieceBand sheet={sheet} />}
          {sheet.secondComponent && <SecondComponentBand sheet={sheet} />}
        </>
      )}
      {inner && <LaminatedBand side="outer" inner={inner} />}
      {sheet.kitOf && <KitPartBand kit={sheet.kitOf} />}

      <Box>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="min-w-0 text-base font-semibold">{sheet.description || sheet.partNo}</h2>
          <span className="text-muted-foreground max-w-[45%] shrink-0 text-right">
            {[style, fluteText(sheet)].filter(Boolean).join(" · ")}
            {!isKit(sheet) && (
              <>
                {" · "}
                <LinerTag board={sheet.board} />
              </>
            )}
          </span>
        </div>
        <div className="mt-1.5">
          <DocketDrawings sheet={sheet} docket={docket} seeCad={seeCad} inner={inner ?? null} />
        </div>
        {flutes !== null && (
          <p className="mt-1 rounded-sm border-2 border-black px-2 py-0.5 text-[12px] font-bold">
            Check the flute: {flutes}
          </p>
        )}
        {glueTabOnLength(sheet) && (
          <p className="mt-1 rounded-sm border-2 border-black px-2 py-0.5 text-[12px] font-bold">
            Check the item: its glue tab is on a length panel. RL Packaging puts the glue tab on the
            smaller width panel.
          </p>
        )}
        <SpecFacts sheet={sheet} docket={docket} inner={inner} />
      </Box>

      <Notes sheet={sheet} />

      {sheet.kitComponents && sheet.kitComponents.length > 0 ? (
        <Box title="Kit components">
          <KitComponents components={sheet.kitComponents} />
        </Box>
      ) : (
        isKit(sheet) && (
          <Box title="Kit components">
            <p className="text-[15px] font-bold">{NO_KIT_PARTS_TEXT}</p>
          </Box>
        )
      )}

      <Box title={docket === "labour" ? "Steps" : inner ? "Outer route" : "Machine route"}>
        <RouteTable
          operations={outerOperations(sheet)}
          does={operationTexts(sheet)}
          none={noStepsText(sheet)}
        />
      </Box>

      <div className="grid flex-1 grid-cols-2 gap-2.5">
        {docket === "labour" && !sheet.board ? null : (
          <Box title={inner ? "Outer board" : "Board"} grow>
            <BoardBlock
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
        <Box title="Packing" grow>
          <PackingBlock sheet={sheet} />
        </Box>
      </div>

      <DocketFooter sheet={sheet} />
    </PrintSheet>
  );
}

/**
 * A laminated box's second page, for whoever makes the inner sleeve: the sleeve flat with
 * its scores, its board (ordered for the job or cut from stock sheets), the steps that make
 * it, and where it goes next.
 */
function InnerSleevePage({
  sheet,
  inner,
}: {
  readonly sheet: JobSheet;
  readonly inner: LaminatedInner;
}) {
  const sleeve = inner.sleeve;
  const blank = sleeve ? [sleeve.blankWidth16ths, sleeve.blankLength16ths] : [];
  // Drawn mirrored, as it lies on the back of the outer: glue tab on the left, so the scores
  // read in the order they are stored (glue tab first), the mirror of page 1's.
  const cross = sleeve ? sleeve.crossScores16ths : [];
  const glueTab = sleeve?.crossScores16ths[0] ?? 0;
  return (
    <PrintSheet
      label={`Job sheet ${sheet.woNo}, inner sleeve`}
      className="job-sheet space-y-2 text-[12px]"
      onePage
    >
      <style>{JOB_SHEET_PRINT_CSS}</style>
      <DocketHeader
        sheet={sheet}
        title="Laminated · Inner sleeve"
        subtitle={pageSubtitle(sheet, "Page 2 of 2")}
      />

      <LaminatedBand side="inner" inner={inner} />

      <Box>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="min-w-0 text-base font-semibold">
            Inner sleeve for {sheet.description || sheet.partNo}
          </h2>
          <span className="text-muted-foreground max-w-[45%] shrink-0 text-right">
            {["Sleeve", inner.board?.fluteCode && `${inner.board.fluteCode} flute`]
              .filter(Boolean)
              .join(" · ")}
            {" · "}
            <LinerTag board={inner.board} />
          </span>
        </div>
        <div className="mt-1.5">
          <InnerSleeveDrawings sheet={sheet} inner={inner} />
        </div>
        {sleeve ? (
          <dl className="mt-2 grid grid-cols-4 gap-x-4 gap-y-1.5 border-t pt-1.5">
            <Size label="Blank (H × L)" inches={sizeInches(blank)} mm={sizeMm(blank)} />
            <Size
              label="Cross scores (glue tab, panels)"
              wide
              inches={scoresInches(cross)}
              mm={scoresMm(cross)}
            />
            <Size label="Glue tab" inches={glueTab > 0 ? `${inchText(glueTab)}″` : "None"} />
            {inner.ownSize ? (
              <Size
                label="Its own size, mirrored"
                inches="Not the outer's blank: cut to this size, glue tab on the left"
                wide
              />
            ) : (
              <Size
                label="Same as the outer, mirrored"
                inches="Blank length and every cross score, glue tab on the left"
                wide
              />
            )}
            <Size
              label="No flaps"
              inches={inner.ownSize ? "Body only" : "Body only, as tall as the outer's depth"}
              wide
            />
          </dl>
        ) : null}
      </Box>

      <Notes sheet={sheet} />

      <Box title="Inner route">
        <RouteTable
          operations={inner.operations}
          does={operationTexts(sheet)}
          none={noStepsText(sheet)}
        />
      </Box>

      <div className="grid flex-1 grid-cols-2 gap-2.5">
        <Box title="Inner board" grow>
          <BoardBlock board={inner.board} />
        </Box>
        <Box title="Next: the laminator" grow>
          <div className="flex flex-1 flex-col gap-1.5">
            <p className="font-medium">
              Laminate onto the back of the outer (page 1), glue tab over its glue tab and scores
              lined up with its cross scores.
            </p>
            <div className="border-border min-h-14 flex-1 rounded-sm border" />
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <WriteIn label="Sleeves made" />
              <WriteIn label="Checked" />
            </div>
          </div>
        </Box>
      </div>

      <DocketFooter sheet={sheet} />
    </PrintSheet>
  );
}

/** The letterhead, the docket's title and barcode, and the job's facts. */
function DocketHeader({
  sheet,
  title,
  subtitle,
}: {
  readonly sheet: JobSheet;
  readonly title: string;
  readonly subtitle: string | undefined;
}) {
  const specRef = sheet.specNo !== null ? itemNumber(sheet.specNo, sheet.versionNo) : "";
  const instructions = lineInstructions(sheet);
  return (
    <>
      {/* No logo: the docket stays in the plant. Title and barcode share one row. */}
      <header className="flex items-center justify-between gap-4 border-b-2 border-foreground pb-1.5">
        <div className="min-w-0">
          <div className="text-2xl leading-tight font-bold tracking-[0.06em] uppercase">
            {sheet.rush && "Rush · "}
            {title}
            {sheet.sample && ` · ${sampleText(sheet.sample)}`}
          </div>
          {subtitle && <div className="text-muted-foreground text-xs">{subtitle}</div>}
          {instructions.length > 0 && (
            <div className="text-sm font-bold">{instructions.join(" · ")}</div>
          )}
          {/* The item's flags with their names: the sheet may print in black and white. */}
          <ItemFlags ids={sheet.flagIds} variant="print" className="text-sm" />
        </div>
        <Barcode value={String(sheet.woNo)} showText={false} className="h-11 w-72 shrink-0" />
      </header>

      <section className="rounded-md border px-3 py-1.5">
        <div className="grid grid-cols-[minmax(0,1fr)_fit-content(45%)] gap-x-6">
          <Fact label="Customer" size="xl">
            {sheet.customerName ?? "Stock job"}
            {sheet.customerCode && (
              <span className="text-muted-foreground ml-2 font-mono text-base font-normal">
                {sheet.customerCode}
              </span>
            )}
          </Fact>
          <Fact label="Customer PO" size="xl">
            {sheet.customerPo || "—"}
          </Fact>
        </div>
        <div className="mt-1 grid grid-cols-[auto_auto_auto_auto_auto_1fr] gap-x-6 border-t pt-1">
          <Fact label="Job no." size="lg" mono>
            {sheet.woNo}
          </Fact>
          <Fact label="Quantity" size="lg">
            {formatInteger(sheet.quantity)}
          </Fact>
          <Fact label="Due" size="lg">
            {formatDate(sheet.dueOn)}
          </Fact>
          <Fact label="Item" mono>
            {specRef || sheet.partNo}
          </Fact>
          <Fact label="Our order" mono>
            {ourOrderText(sheet)}
          </Fact>
          <Fact label="Customer ref">{sheet.customerRef || "—"}</Fact>
        </div>
      </section>
    </>
  );
}

function Notes({ sheet }: { readonly sheet: JobSheet }) {
  const notes = jobNotes(sheet);
  if (notes.length === 0) return null;
  return (
    <Box title="Notes" tone="warning">
      {notes.map((n, i) => (
        <p key={i} className="whitespace-pre-line">
          {n}
        </p>
      ))}
    </Box>
  );
}

function DocketFooter({ sheet }: { readonly sheet: JobSheet }) {
  return (
    <footer className="text-muted-foreground flex items-end justify-between gap-4 border-t pt-1 text-[10px]">
      <span>
        Job {sheet.woNo} · raised {formatDate(sheet.createdAt)}
        {sheet.jobSheetPrintedAt && ` · first printed ${formatDate(sheet.jobSheetPrintedAt)}`}
        {sheet.jobSheetVoidNote && (
          <span data-testid="job-sheet-replaces">
            {" "}
            · Replaces the earlier copy. {sheet.jobSheetVoidNote}
          </span>
        )}
      </span>
      <SixteenthsChart />
    </footer>
  );
}

/** 1/16 to 15/16, each in lowest terms with its decimal: 1/8 is .125. */
const SIXTEENTHS = Array.from({ length: 15 }, (_, i) => {
  let num = i + 1;
  let den = 16;
  while (num % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  return { fraction: `${num}/${den}`, decimal: String((i + 1) / 16).replace(/^0/, "") };
});

/**
 * A tiny chart of sixteenths as decimals in the footer, for reading a tape measure against the
 * docket's decimal inches. Kept small so it never competes with the job.
 */
function SixteenthsChart() {
  return (
    <table
      aria-label="Sixteenths of an inch as decimals"
      className="shrink-0 border-collapse text-center text-[6.5px] leading-[1.15]"
    >
      <tbody>
        <tr>
          <th scope="row" className="pr-1 align-middle font-semibold">
            16ths
          </th>
          {SIXTEENTHS.map((s) => (
            <td key={s.fraction} className="border-l-[0.5px] px-[2px]">
              <span className="block font-semibold">{s.fraction}</span>
              <span className="block">{s.decimal}</span>
            </td>
          ))}
        </tr>
      </tbody>
    </table>
  );
}

/**
 * LAMINATED under the heading of both pages of a laminated box: the outer points to the sleeve
 * on page 2, the sleeve names its board, and both say to line the scores up so the laminated
 * blank folds as a box. No "glued to" line: the floor found it confusing.
 */
function LaminatedBand({
  side,
  inner,
}: {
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
    <Band label="Laminated" note={note}>
      <BandFact label="Inner">Sleeve · page 2</BandFact>
    </Band>
  ) : (
    <Band label="Laminated" note={note}>
      <BandFact label="This page">Inner sleeve</BandFact>
      <BandFact label="Board">{board}</BandFact>
    </Band>
  );
}

function Box({
  title,
  tone,
  grow,
  children,
}: {
  readonly title?: string;
  readonly tone?: "warning";
  /** Stretch to its row's height, the content's write-in box taking the room. */
  readonly grow?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <section
      className={cn(
        "break-inside-avoid rounded-md border px-3 py-1.5",
        grow && "flex flex-col",
        tone === "warning" && "border-warning bg-warning-soft text-warning-ink",
      )}
    >
      {title && <SectionHeading>{title}</SectionHeading>}
      {children}
    </section>
  );
}

function Fact({
  label,
  size,
  mono,
  children,
}: {
  readonly label: string;
  readonly size?: "lg" | "xl";
  readonly mono?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="text-muted-foreground text-[10.5px]">{label}</div>
      <div
        className={cn(
          "font-medium",
          // The customer and their PO wrap, so a long PO never cuts the customer's name.
          size === "xl" ? "line-clamp-2 text-xl leading-tight font-bold" : "truncate",
          size === "lg" && "text-base font-semibold",
          mono && "font-mono",
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** A size in inches with its millimetres under it, for the spec facts. */
function Size({
  label,
  inches,
  mm,
  wide,
}: {
  readonly label: string;
  readonly inches: string;
  readonly mm?: string | undefined;
  /** Two columns wide, for a long run of scores. */
  readonly wide?: boolean | undefined;
}) {
  return (
    <div className={cn("min-w-0", wide && "col-span-2")}>
      <dt className="text-muted-foreground text-[10.5px]">{label}</dt>
      <dd className="font-medium tabular">
        {inches || "—"}
        {mm && <div className="text-muted-foreground text-[10.5px] font-normal">{mm}</div>}
      </dd>
    </div>
  );
}

/** The numbers the machines are set to, under the drawings; which ones depends on the docket. */
function SpecFacts({
  sheet,
  docket,
  inner,
}: {
  readonly sheet: JobSheet;
  readonly docket: DocketType;
  readonly inner?: LaminatedInner | undefined;
}) {
  // The die and plate print in their own bands above.
  const facts = specFacts(sheet, docket, { tooling: false, hasInner: inner !== undefined });
  if (facts.length === 0) return null;
  return (
    <dl className="mt-2 grid grid-cols-4 gap-x-4 gap-y-1.5 border-t pt-1.5">
      {facts.map((fact) => (
        <Size
          key={fact.key}
          label={fact.label}
          inches={fact.value}
          mm={fact.detail}
          wide={fact.wide}
        />
      ))}
    </dl>
  );
}

/**
 * A bold band per tool the job needs, under the heading so nobody misses it: DIE CUT with the
 * die and where it is kept, PRINTED with the plate, where it is kept, the inks, and the
 * instruction to take the print from the CAD.
 */
function ToolingBands({ sheet }: { readonly sheet: JobSheet }) {
  if (!sheet.dieCut && !sheet.printed) return null;
  return (
    <div className="space-y-1.5">
      {sheet.dieCut && (
        <Band label="Die cut">
          <BandFact label="Die">
            {dieText(sheet) || <Missing>Die ref not on the item</Missing>}
          </BandFact>
          <BandFact label="Kept at">
            {sheet.dieLocation ?? <Missing>Location not recorded</Missing>}
          </BandFact>
          {dieSheetFacts(sheet).map((fact) => (
            <BandFact key={fact.label} label={fact.label}>
              {fact.value ?? <Missing>{fact.missing}</Missing>}
            </BandFact>
          ))}
        </Band>
      )}
      {sheet.printed && (
        <Band
          label="Printed"
          note={`See the CAD for the print. Check the ${
            sheet.crossScores16ths.length > 0 || sheet.millScores16ths.length > 0
              ? "scores"
              : "blank size"
          } match the CAD before running or the print won't line up.`}
        >
          <BandFact label="Plate">
            {sheet.printRef || <Missing>Plate ref not on the item</Missing>}
          </BandFact>
          <BandFact label="Kept at">
            {sheet.plateLocation ?? <Missing>Location not recorded</Missing>}
          </BandFact>
          <BandFact label={printMethodText(sheet)}>
            {sheet.colours.join(", ") || "Colours not on the item"}
          </BandFact>
        </Band>
      )}
    </div>
  );
}

/**
 * TWO PIECE under the heading of a two-piece box: each box is two of the piece drawn, glued at
 * the corners, so the floor makes twice the quantity in pieces.
 */
function TwoPieceBand({ sheet }: { readonly sheet: JobSheet }) {
  return (
    <Band
      label="Two piece"
      note={`Each box is ${sheet.piecesPerBox} of the piece drawn below, glued at the corners.`}
    >
      <BandFact label="Pieces per box">{sheet.piecesPerBox}</BandFact>
      <BandFact label="Pieces to make">
        {formatInteger(sheet.quantity * sheet.piecesPerBox)}
      </BandFact>
      <BandFact label="Boxes">{formatInteger(sheet.quantity)}</BandFact>
    </Band>
  );
}

/**
 * PARTITION (Trello card 121): one item, its long and short pieces underneath. Each piece, how
 * many the job makes, and each sheet they are cut from with the sheets the job takes.
 */
function PartitionBand({ sheet }: { readonly sheet: JobSheet }) {
  const p = sheet.partition!;
  const sheets = partitionSheetsFor(p, sheet.quantity);
  const inches = (w: number, l: number) => `${inchesText(w)} × ${inchesText(l)}″`;
  return (
    <Band
      label="Partition"
      note={[`${p.cells} · ${partitionCutText(p)}`, ...partitionWorking(p, sheet.quantity)]
        .map((text) => `${text}.`)
        .join(" ")}
    >
      {p.pieces.map((x) => (
        <BandFact key={x.key} label={`${x.label} (H × L)`}>
          {x.perUnit} × {inches(x.heightIn, x.lengthIn)} ·{" "}
          {formatInteger(sheet.quantity * x.perUnit)}
        </BandFact>
      ))}
      {sheets.map(({ sheet: s, sheets: n }) => (
        <BandFact key={s.key} label={`${s.label} sheet (W × L)`}>
          {inches(s.widthIn, s.lengthIn)} · {s.up} up · {formatInteger(n)} sheets
          {s.dieWidthIn !== null && s.dieLengthIn !== null
            ? ` · die ${inches(s.dieWidthIn, s.dieLengthIn)}`
            : ""}
        </BandFact>
      ))}
    </Band>
  );
}

/**
 * COMPONENT 2 for a style of two components with its own blank (OrderlineBOX `dimwidth2`,
 * `nodecal2`): that blank, its number out and the sheets of it the job needs, besides the
 * piece drawn below.
 */
function SecondComponentBand({ sheet }: { readonly sheet: JobSheet }) {
  const second = sheet.secondComponent!;
  const blank = [second.blankWidth16ths, second.blankLength16ths];
  const sheetSize = [second.sheetDeckle16ths, second.sheetChop16ths];
  return (
    <Band
      label="Component 2"
      note={`Each box also takes ${second.piecesPerBox} of this blank, cut from its own sheets.`}
    >
      <BandFact label="Blank (W × L)">{sizeInches(blank)}</BandFact>
      <BandFact label="Number out (W × L)">
        {second.numberOutDeckle} × {second.numberOutChop}
      </BandFact>
      <BandFact label="Sheet (W × L)">{sizeInches(sheetSize)}</BandFact>
      <BandFact label="Pieces to make">
        {formatInteger(sheet.quantity * second.piecesPerBox)}
      </BandFact>
      <BandFact label="Sheets">{formatInteger(second.sheetsRequired)}</BandFact>
      <BandFact label="MSF">{msfText(second.msf)}</BandFact>
    </Band>
  );
}

function Band({
  label,
  note,
  children,
}: {
  readonly label: string;
  readonly note?: string;
  readonly children?: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="flex break-inside-avoid overflow-hidden rounded-md border-2 border-black"
    >
      <div
        className={cn(
          "docket-band-label flex w-32 shrink-0 items-center justify-center bg-black px-2 text-center leading-tight font-extrabold tracking-[0.08em] text-white uppercase",
          label.length > 8 ? "text-[15px]" : "text-lg",
        )}
      >
        {label}
      </div>
      <div className="min-w-0 flex-1 px-3 py-1">
        <dl className="flex flex-wrap gap-x-8 gap-y-1">{children}</dl>
        {note && <p className="mt-0.5 text-[11px] leading-snug font-semibold">{note}</p>}
      </div>
    </section>
  );
}

function BandFact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-[10.5px]">{label}</dt>
      <dd className="text-[15px] font-bold">{children}</dd>
    </div>
  );
}

function Missing({ children }: { readonly children: ReactNode }) {
  return <span className="font-semibold italic">{children}</span>;
}

function BoardBlock({
  board,
  none = "No board on the item.",
  unknown = false,
  issuedQty = 0,
  overagePct = 0,
  orders = [],
  second = null,
}: {
  readonly board: JobSheet["board"];
  /** What it says with no board on the item. */
  readonly none?: string;
  /** A partition with no pieces on file: its sheets can't be worked out. */
  readonly unknown?: boolean;
  readonly issuedQty?: number;
  /** Stock board's overage at issue, percent; 0 for none. */
  readonly overagePct?: number;
  readonly orders?: JobSheet["boardOrders"];
  /** Component 2, cut from its own sheets of the same board: counted in the MSF total. */
  readonly second?: JobSheet["secondComponent"];
}) {
  if (!board) return <p className="text-muted-foreground">{none}</p>;
  // Sheets someone chose for the job (a board decision) are known, pieces or no pieces.
  const notKnown = unknown && board.sheetsRequired === 0;
  const size = [board.sheetDeckle16ths, board.sheetChop16ths];
  return (
    <div className="flex flex-1 flex-col gap-1.5">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <Row label="Grade">
          {board.grade}
          {board.fluteCode ? ` · ${board.fluteCode} flute` : ""}
        </Row>
        {board.boardCombination && (
          <Row label="Combination">
            <span data-testid="job-sheet-combination">
              {combinationText(board.boardCombination)}
            </span>
          </Row>
        )}
        {!isSolidBoard(board) && (
          <Row label="Liner">
            <span className="font-extrabold tracking-[0.06em] uppercase">
              {linerText[boardLiner(board) ?? "kraft"]}
            </span>
          </Row>
        )}
        <Row label={board.source === "stock" ? "Stock sheet" : "From"}>
          {board.source === "stock"
            ? (board.partNo ?? "—")
            : (board.supplierName ?? board.supplierCode ?? "—")}
        </Row>
        <Row label={board.orderSheet ? "Press sheet (W × L)" : "Sheet (W × L)"}>
          {board.sheetDeckle16ths > 0 ? sizeInches(size) : "—"}
        </Row>
        <Row label={board.orderSheet ? "Press sheets" : "Sheets needed"}>
          {notKnown ? NOT_KNOWN_SHEETS_TEXT : formatInteger(board.sheetsRequired)}
          {board.numberUp > 1 && !unknown && (
            <span className="text-muted-foreground font-normal"> ({board.numberUp} out)</span>
          )}
        </Row>
        {board.rest && (
          <Row label="And its own board">
            <span data-testid="job-sheet-rest">{restBoardText(board.rest)}</span>
          </Row>
        )}
        {board.orderSheet && (
          <>
            <Row label="Order sheet (W × L)">
              <span data-testid="job-sheet-order-sheet">
                {sizeInches([board.orderSheet.sheetDeckle16ths, board.orderSheet.sheetChop16ths])}
              </span>
              <span className="text-muted-foreground font-normal">
                {" "}
                ({board.orderSheet.across} × {board.orderSheet.along} press sheets)
              </span>
            </Row>
            <Row label="Order sheets">
              <span data-testid="job-sheet-order-sheets">
                {formatInteger(board.orderSheet.sheets)}
              </span>
              <span className="text-muted-foreground font-normal">, cut down first</span>
            </Row>
          </>
        )}
        {!notKnown && (
          <Row label="MSF">
            <span data-testid="job-sheet-msf">{msfText(board.msf)}</span>
          </Row>
        )}
        {second && (
          <Row label="MSF with comp. 2">
            <span data-testid="job-sheet-msf-total">{msfText(board.msf + second.msf)}</span>
          </Row>
        )}
        {board.source === "stock" && overagePct > 0 && !notKnown && (
          <Row label="To issue">
            {/* Both components, as the issue dialog counts them. */}
            {formatInteger(
              withOverage(
                board.sheetsRequired + (board.rest?.sheets ?? 0) + (second?.sheetsRequired ?? 0),
                overagePct,
              ),
            )}
            <span className="text-muted-foreground font-normal"> (+{overagePct}% at issue)</span>
          </Row>
        )}
        {issuedQty !== 0 && <Row label="Issued">{formatInteger(issuedQty)}</Row>}
      </dl>
      {/* Room to write in the sheets that came in, delivery by delivery. */}
      <div className="border-border text-muted-foreground min-h-16 flex-1 rounded-sm border px-1.5 pt-0.5 text-[10.5px]">
        Sheets received
      </div>
      {orders.map((o) => (
        <div key={`${o.poNo}-${o.lineNo}`} className="text-muted-foreground text-[11px]">
          <span className="text-foreground font-mono">PO {o.poNo}</span> ·{" "}
          {formatInteger(o.quantity)}
          {o.sheetDeckle16ths !== null && o.sheetChop16ths !== null && o.sheetDeckle16ths > 0
            ? ` (${msfText(boardMsf(o.quantity, sheetFt2Of(o.sheetDeckle16ths, o.sheetChop16ths)))})`
            : ""}{" "}
          due {formatDate(o.dueOn)}
          {o.receivedQty > 0 && ` · ${formatInteger(o.receivedQty)} in`}
        </div>
      ))}
    </div>
  );
}

/** Thousands of square feet of board: "12.35 MSF". */
const msfText = (msf: number) => `${formatNumber(msf)} MSF`;

function PackingBlock({ sheet }: { readonly sheet: JobSheet }) {
  const pallets = sheet.palletQty > 0 ? Math.ceil(sheet.quantity / sheet.palletQty) : null;
  return (
    <div className="flex flex-1 flex-col gap-1.5">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <Row label="Pallet">
          {sheet.palletTypeDescription || sheet.palletTypeCode || "—"}
          {pallets !== null && (
            <span className="text-muted-foreground font-normal">
              {" "}
              · {pallets} of {formatInteger(sheet.palletQty)}
              {sheet.packing.palletQtyFixed && " (fixed)"}
            </span>
          )}
        </Row>
        {packingText({ ...sheet.packing, palletQtyFixed: false }) !== "" && (
          <Row label="Packing">{packingText({ ...sheet.packing, palletQtyFixed: false })}</Row>
        )}
        {sheet.bundled && (
          <Row label="Bundles">
            {sheet.bundleQty > 0 ? `${formatInteger(sheet.bundleQty)} each` : "Bundled"}
          </Row>
        )}
      </dl>
      {/* Room for the floor to write pallet counts in by hand. */}
      <div className="border-border min-h-16 flex-1 rounded-sm border" />
      <div className="grid grid-cols-2 gap-2 text-[11px]">
        <WriteIn label="Total" />
        <WriteIn label="Checked" />
      </div>
    </div>
  );
}

const linerText: Record<BoardLiner, string> = {
  kraft: "Kraft",
  white: "White",
  coated: "Coated white",
};

/**
 * "Kraft" or "White" as text after the style and flute beside the product's name, so nobody
 * runs the wrong board; a job with no board on its item says the item doesn't say.
 */
function LinerTag({ board }: { readonly board: JobSheet["board"] }) {
  const liner = boardLiner(board);
  return (
    <span className="text-foreground font-semibold">
      {liner === null || board === null
        ? "Kraft or white not on the item"
        : isSolidBoard(board)
          ? board.grade
          : linerText[liner]}
    </span>
  );
}

function WriteIn({ label }: { readonly label: string }) {
  return (
    <div className="flex items-end gap-1">
      <span className="text-muted-foreground whitespace-nowrap">{label}</span>
      <span className="border-foreground/60 h-4 flex-1 border-b" />
    </div>
  );
}

/** Label and value on one row. */
function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular">{children}</dd>
    </div>
  );
}

/** KIT PART under a component's heading: the kit it goes into and when that is due. */
function KitPartBand({ kit }: { readonly kit: NonNullable<JobSheet["kitOf"]> }) {
  return (
    <Band label="Kit part" note={`Goes into ${kit.description || kit.partNo}.`}>
      <BandFact label="Kit job">{kit.woNo}</BandFact>
      <BandFact label="Kit">{kit.partNo}</BandFact>
      <BandFact label="Kits">{formatInteger(kit.quantity)}</BandFact>
      <BandFact label="Kit due">{formatDate(kit.dueOn)}</BandFact>
    </Band>
  );
}

/** What goes into each kit, how many the job needs, and where they come from. */
function KitComponents({
  components,
}: {
  readonly components: NonNullable<JobSheet["kitComponents"]>;
}) {
  return (
    <table className="w-full text-[11.5px]" aria-label="Kit components">
      <thead className="text-muted-foreground text-left">
        <tr>
          <th className="font-medium">Component</th>
          <th className="font-medium">Description</th>
          <th className="text-right font-medium">Per kit</th>
          <th className="text-right font-medium">Needed</th>
          <th className="pl-4 font-medium">From</th>
        </tr>
      </thead>
      <tbody>
        {components.map((c) => (
          <tr key={c.partNo} className="border-t">
            <td className="font-mono font-medium">{c.partNo}</td>
            <td>{c.description || "—"}</td>
            <td className="text-right tabular">{formatNumber(c.qtyPerKit)}</td>
            <td className="text-right tabular">{formatNumber(c.requiredQty)}</td>
            <td className="pl-4">{componentSource(c)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RouteTable({
  operations,
  does,
  none,
}: {
  readonly operations: JobSheet["operations"];
  /** `operationTexts` of the sheet. */
  readonly does: ReadonlyMap<number, string>;
  /** What it says with no steps. */
  readonly none: string;
}) {
  if (operations.length === 0) {
    return <p className="font-semibold">{none}</p>;
  }
  return (
    <table className="w-full text-[11.5px]">
      <thead className="text-muted-foreground text-left">
        <tr>
          <th className="w-5 font-medium">#</th>
          <th className="font-medium">Machine</th>
          <th className="font-medium">Operation</th>
          <th className="text-right font-medium">Planned</th>
          <th className="text-right font-medium">Qty</th>
          <th className="w-24 pl-4 font-medium">Good qty</th>
          <th className="w-24 pl-3 font-medium">Initials</th>
        </tr>
      </thead>
      <tbody>
        {operations.map((op, i) => (
          <tr key={op.seq} className="h-7 border-t">
            <td>{i + 1}</td>
            <td>
              {op.outsideProcess !== null ? (
                <span className="font-medium">Outwork: {op.outsideProcess}</span>
              ) : (
                <>
                  <span className="font-mono font-medium">{op.machineCode}</span>
                  {op.machineDescription && (
                    <span className="text-muted-foreground"> {op.machineDescription}</span>
                  )}
                </>
              )}
            </td>
            <td>{does.get(op.seq)}</td>
            <td className="text-right whitespace-nowrap">{formatDate(op.plannedOn)}</td>
            <td className="text-right tabular">{formatInteger(op.plannedQty)}</td>
            {op.completedAt ? (
              <>
                <td className="pl-4 tabular">{formatInteger(op.bookedQty)}</td>
                <td className="text-muted-foreground pl-3 whitespace-nowrap">
                  Done {formatDate(op.completedAt)}
                </td>
              </>
            ) : (
              <>
                <td className="pl-4">
                  <span className="border-foreground/60 inline-block h-4 w-full border-b" />
                </td>
                <td className="pl-3">
                  <span className="border-foreground/60 inline-block h-4 w-full border-b" />
                </td>
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
