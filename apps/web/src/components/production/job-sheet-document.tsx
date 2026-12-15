import type { DocketType, JobSheet, SpecClosure, SpecJoint } from "@rl-one/domain";
import type { ReactNode } from "react";
import { Barcode, PrintSheet, SectionHeading } from "@/components/print/print-page";
import {
  DocketDrawings,
  InnerSleeveDrawings,
  productShape,
} from "@/components/production/docket-drawings";
import {
  type LaminatedInner,
  laminatedInner,
  outerOperations,
} from "@/components/production/laminate-inner";
import { type PartitionPiece, partitionPieces } from "@/components/production/partition-pieces";
import { closureLabel, jointLabel, printLabel } from "@/components/specs/spec-detail";
import { formatDate, formatInteger } from "@/lib/format";
import { inchText, scoresInches, scoresMm, sizeInches, sizeMm, toMm } from "@/lib/units";
import { cn } from "@/lib/utils";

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
 * print from the CAD and to check the scores against it, or the print will not line up.
 */

export const docketLabel: Record<DocketType, string> = {
  box: "Box docket",
  laminated: "Laminated docket",
  labour: "Labour docket",
  pad_die_cut: "Pad / die cut docket",
  partition: "Partition docket",
};

export { docketTypes } from "@rl-one/domain/literals";

/** The docket's title: a die-cut job says so whichever docket it prints on. */
export const docketTitle = (docket: DocketType, sheet: Pick<JobSheet, "dieCut">) => {
  if (!sheet.dieCut) return docket === "pad_die_cut" ? "Pad docket" : docketLabel[docket];
  return docket === "pad_die_cut" ? "Die cut docket" : `Die cut · ${docketLabel[docket]}`;
};

/**
 * On paper, everything prints in solid black: a laser printer dithers grey text and brown
 * line work into dots, which reads as blurry. The board tints of the drawings stay.
 */
const JOB_SHEET_PRINT_CSS = `
@media print {
  .job-sheet { --muted-foreground: #000; --foreground: #000; --card-foreground: #000; }
  .job-sheet :not(.docket-band-label) { color: #000 !important; }
  .job-sheet svg text, .job-sheet svg tspan { fill: #000 !important; }
  .job-sheet svg [stroke="#2b2621"] { stroke: #000; }
  .job-sheet .border-warning { border-color: #000; }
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
    sheet.specialRequirements.trim(),
    sheet.jobNotes.trim(),
    sheet.orderInstructions.trim() ? `Order: ${sheet.orderInstructions.trim()}` : "",
  ].filter(Boolean);

const pageSubtitle = (sheet: JobSheet, page?: string) =>
  [page, sheet.jobSheetPrintedAt ? "Reprint" : ""].filter(Boolean).join(" · ") || undefined;

/**
 * A slotted box whose glue tab joins a length panel: RL Packaging puts it on the smaller
 * width panel (glue tab | W | L | W | L, or glue tab | W | L on one piece of a two-piece box),
 * so an older spec scored the other way is flagged rather than redrawn.
 */
export const glueTabOnLength = (sheet: JobSheet) => {
  const cross = sheet.crossScores16ths;
  if (sheet.dieCut || cross.length !== (sheet.piecesPerBox === 2 ? 3 : 5)) return false;
  const [tab = 0, first = 0, second = 0] = cross;
  return tab < Math.min(...cross.slice(1)) && first > second;
};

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

      {docket !== "labour" && <ToolingBands sheet={sheet} />}
      {sheet.piecesPerBox > 1 && <TwoPieceBand sheet={sheet} />}
      {inner && <LaminatedBand side="outer" inner={inner} />}

      <Box>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold">{sheet.description || sheet.partNo}</h2>
          <span className="text-muted-foreground shrink-0">
            {[style, sheet.fluteCode && `${sheet.fluteCode} flute`].filter(Boolean).join(" · ")}
          </span>
        </div>
        <div className="mt-1.5">
          <DocketDrawings sheet={sheet} docket={docket} seeCad={seeCad} inner={inner ?? null} />
        </div>
        {glueTabOnLength(sheet) && (
          <p className="mt-1 rounded-sm border-2 border-black px-2 py-0.5 text-[12px] font-bold">
            Check the spec: its glue tab is on a length panel. RL Packaging puts the glue tab on the
            smaller width panel.
          </p>
        )}
        <SpecFacts sheet={sheet} docket={docket} inner={inner} />
      </Box>

      <Notes sheet={sheet} />

      <Box title={docket === "labour" ? "Steps" : inner ? "Outer route" : "Machine route"}>
        <RouteTable operations={outerOperations(sheet)} />
      </Box>

      <div className="grid grid-cols-2 gap-2.5">
        {docket === "labour" && !sheet.board ? null : (
          <Box title={inner ? "Outer board" : "Board"}>
            <BoardBlock
              board={sheet.board}
              issuedQty={sheet.issuedQty}
              orders={sheet.boardOrders}
            />
          </Box>
        )}
        <Box title="Packing">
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
          <h2 className="text-base font-semibold">
            Inner sleeve for {sheet.description || sheet.partNo}
          </h2>
          <span className="text-muted-foreground shrink-0">
            {["Sleeve", inner.board?.fluteCode && `${inner.board.fluteCode} flute`]
              .filter(Boolean)
              .join(" · ")}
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
            <Size
              label="Same as the outer, mirrored"
              inches="Blank length and every cross score, glue tab on the left"
              wide
            />
            <Size label="No flaps" inches="Body only, as tall as the outer's depth" wide />
          </dl>
        ) : null}
      </Box>

      <Notes sheet={sheet} />

      <Box title="Inner route">
        <RouteTable operations={inner.operations} />
      </Box>

      <div className="grid grid-cols-2 gap-2.5">
        <Box title="Inner board">
          <BoardBlock board={inner.board} />
        </Box>
        <Box title="Next: the laminator">
          <div className="space-y-1.5">
            <p className="font-medium">
              Laminate onto the back of the outer (page 1), glue tab over its glue tab and scores
              lined up with its cross scores.
            </p>
            <div className="border-border h-8 rounded-sm border" />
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
  const specRef =
    sheet.specNo !== null ? `${sheet.specNo}.${String(sheet.versionNo ?? 1).padStart(3, "0")}` : "";
  return (
    <>
      {/* No logo: the docket stays in the plant. Title and barcode share one row. */}
      <header className="flex items-center justify-between gap-4 border-b-2 border-foreground pb-1.5">
        <div className="min-w-0">
          <div className="text-2xl leading-tight font-bold tracking-[0.06em] uppercase">
            {title}
          </div>
          {subtitle && <div className="text-muted-foreground text-xs">{subtitle}</div>}
        </div>
        <Barcode value={String(sheet.woNo)} showText={false} className="h-11 w-72 shrink-0" />
      </header>

      <section className="rounded-md border px-3 py-1.5">
        <div className="grid grid-cols-[1fr_auto] gap-x-6">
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
          <Fact label="Order" mono>
            {sheet.orderNo !== null ? `${sheet.orderNo}/${sheet.lineNo}` : "Stock"}
          </Fact>
          <Fact label="Spec" mono>
            {specRef || sheet.partNo}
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
    <footer className="text-muted-foreground flex justify-between border-t pt-1 text-[10px]">
      <span>
        Job {sheet.woNo} · raised {formatDate(sheet.createdAt)}
        {sheet.jobSheetPrintedAt && ` · first printed ${formatDate(sheet.jobSheetPrintedAt)}`}
      </span>
      <span>Inches, with millimetres beside them (1″ = 25.4 mm)</span>
    </footer>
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
    ? "Not on the spec"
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
  children,
}: {
  readonly title?: string;
  readonly tone?: "warning";
  readonly children: ReactNode;
}) {
  return (
    <section
      className={cn(
        "break-inside-avoid rounded-md border px-3 py-1.5",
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
          "truncate font-medium",
          size === "lg" && "text-base font-semibold",
          size === "xl" && "text-xl leading-tight font-bold",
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
  readonly wide?: boolean;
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
  const shape = productShape(sheet, docket);
  // A pad or strip with no product size on the spec is its blank, as its drawing shows.
  const dims =
    shape === "flat" || shape === "partition"
      ? [sheet.length16ths || sheet.blankLength16ths, sheet.width16ths || sheet.blankWidth16ths]
      : [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
  const blank = [sheet.blankWidth16ths, sheet.blankLength16ths];
  const numberUp = sheet.numberOutDeckle * sheet.numberOutChop;
  const pieces = shape === "partition" ? partitionPieces(sheet) : null;
  if (pieces) {
    const total = pieces.cellsAlong * pieces.cellsAcross;
    const inside = [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
    return (
      <dl className="mt-2 grid grid-cols-4 gap-x-4 gap-y-1.5 border-t pt-1.5">
        <Size label="Inside size (L × W × H)" inches={sizeInches(inside)} mm={sizeMm(inside)} />
        <Size label="Cells" inches={`${pieces.cellsAlong} × ${pieces.cellsAcross} = ${total}`} />
        <PieceFacts piece={pieces.long} cells={pieces.cellsAlong} />
        <PieceFacts piece={pieces.short} cells={pieces.cellsAcross} />
      </dl>
    );
  }
  const facts: Array<ReactNode> = [];
  facts.push(
    <Size
      key="size"
      label={
        shape === "partition"
          ? "Strip (L × H)"
          : shape === "flat"
            ? "Size (L × W)"
            : "Inside size (L × W × D)"
      }
      inches={sizeInches(dims)}
      mm={sizeMm(dims)}
    />,
  );
  if (shape !== "flat" && shape !== "partition" && docket !== "labour") {
    facts.push(
      <Size key="blank" label="Blank (W × L)" inches={sizeInches(blank)} mm={sizeMm(blank)} />,
    );
  }
  if (shape === "partition") {
    facts.push(
      <Size
        key="slots"
        label="Slot spacing"
        inches={scoresInches(sheet.millScores16ths) || "None"}
        mm={scoresMm(sheet.millScores16ths)}
      />,
    );
  } else if (docket !== "labour") {
    // A slotted blank is drawn turned half a turn (glue flap on the right): list its scores
    // in the order they are drawn, left to right and top to bottom.
    const asDrawn = shape === "box" && !sheet.dieCut;
    const mill = asDrawn ? [...sheet.millScores16ths].reverse() : sheet.millScores16ths;
    const cross = asDrawn ? [...sheet.crossScores16ths].reverse() : sheet.crossScores16ths;
    if (sheet.millScores16ths.length > 0) {
      facts.push(
        <Size
          key="mill"
          label={shape === "box" ? "Mill scores (flap–depth–flap)" : "Scores"}
          inches={scoresInches(mill)}
          mm={scoresMm(mill)}
        />,
      );
    }
    if (sheet.crossScores16ths.length > 0) {
      facts.push(
        <Size
          key="cross"
          wide={sheet.crossScores16ths.length > 3}
          label={
            asDrawn
              ? "Cross scores (panels, glue flap)"
              : shape === "box"
                ? "Cross scores (glue flap, panels)"
                : "Cross scores"
          }
          inches={scoresInches(cross)}
          mm={scoresMm(cross)}
        />,
      );
    }
  }
  if ((shape === "box" || shape === "tray") && docket !== "labour" && sheet.closure !== "none") {
    const joint =
      sheet.joint === "none" ? "" : (jointLabel[sheet.joint as SpecJoint] ?? sheet.joint);
    facts.push(
      <Size
        key="closure"
        label="Closure"
        inches={closureLabel[sheet.closure as SpecClosure] ?? sheet.closure}
        mm={[
          joint && `${joint} joint`,
          sheet.glueFlap16ths > 0 && `${inchText(sheet.glueFlap16ths)}″ glue flap`,
        ]
          .filter(Boolean)
          .join(" · ")}
      />,
    );
  }
  if (numberUp > 1 && docket !== "labour") {
    facts.push(
      <Size
        key="up"
        label="Number out"
        inches={`${sheet.numberOutDeckle} × ${sheet.numberOutChop} = ${numberUp}`}
      />,
    );
  }
  if (docket === "laminated" && !inner) {
    facts.push(<Size key="inner" label="Inner" inches="Not on the spec" />);
  }
  if (docket === "labour" && sheet.printed) {
    facts.push(<Size key="print" label="Print" inches={printMethodText(sheet)} />);
  }
  return <dl className="mt-2 grid grid-cols-4 gap-x-4 gap-y-1.5 border-t pt-1.5">{facts}</dl>;
}

/** A partition piece's count and size, and how far apart its slots are. */
function PieceFacts({
  piece,
  cells,
}: {
  readonly piece: PartitionPiece;
  /** Cells along the piece: one more than its slots. */
  readonly cells: number;
}) {
  const size = [piece.length16ths, piece.height16ths];
  const every = piece.length16ths / cells;
  const name = piece.kind === "long" ? "Long pieces" : "Short pieces";
  return (
    <>
      <Size
        label={`${name} (L × H)`}
        inches={`${piece.count} × ${sizeInches(size)}`}
        mm={sizeMm(size)}
      />
      <Size
        label={`${name}: slots from the ${piece.slotFrom}`}
        inches={`${cells - 1} slots, every ${inchText(every)}″`}
        mm={`${toMm(every)} mm apart, cut halfway`}
      />
    </>
  );
}

const printMethodText = (sheet: JobSheet) =>
  sheet.printMethod
    ? (printLabel[sheet.printMethod as keyof typeof printLabel] ?? sheet.printMethod)
    : "Printed";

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
            {sheet.dieRef || <Missing>Die ref not on the spec</Missing>}
          </BandFact>
          <BandFact label="Kept at">
            {sheet.dieLocation ?? <Missing>Location not recorded</Missing>}
          </BandFact>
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
            {sheet.printRef || <Missing>Plate ref not on the spec</Missing>}
          </BandFact>
          <BandFact label="Kept at">
            {sheet.plateLocation ?? <Missing>Location not recorded</Missing>}
          </BandFact>
          <BandFact label={printMethodText(sheet)}>
            {sheet.colours.join(", ") || "Colours not on the spec"}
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

function Band({
  label,
  note,
  children,
}: {
  readonly label: string;
  readonly note?: string;
  readonly children: ReactNode;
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
  issuedQty = 0,
  orders = [],
}: {
  readonly board: JobSheet["board"];
  readonly issuedQty?: number;
  readonly orders?: JobSheet["boardOrders"];
}) {
  if (!board) return <p className="text-muted-foreground">No board on the spec.</p>;
  const size = [board.sheetDeckle16ths, board.sheetChop16ths];
  return (
    <div className="space-y-1.5">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <Row label="Grade">
          {board.grade}
          {board.fluteCode ? ` · ${board.fluteCode} flute` : ""}
        </Row>
        <Row label={board.source === "stock" ? "Stock sheet" : "From"}>
          {board.source === "stock"
            ? (board.partNo ?? "—")
            : (board.supplierName ?? board.supplierCode ?? "—")}
        </Row>
        <Row label="Sheet" metric={board.sheetDeckle16ths > 0 ? sizeMm(size) : ""}>
          {board.sheetDeckle16ths > 0 ? sizeInches(size) : "—"}
        </Row>
        <Row label="Sheets needed">
          {formatInteger(board.sheetsRequired)}
          {board.numberUp > 1 && (
            <span className="text-muted-foreground font-normal"> ({board.numberUp} out)</span>
          )}
        </Row>
        {issuedQty !== 0 && <Row label="Issued">{formatInteger(issuedQty)}</Row>}
      </dl>
      {/* Room to write in the sheets that came in, delivery by delivery. */}
      <div className="border-border text-muted-foreground h-12 rounded-sm border px-1.5 pt-0.5 text-[10.5px]">
        Sheets received
      </div>
      {orders.map((o) => (
        <div key={`${o.poNo}-${o.lineNo}`} className="text-muted-foreground text-[11px]">
          <span className="text-foreground font-mono">PO {o.poNo}</span> ·{" "}
          {formatInteger(o.quantity)} due {formatDate(o.dueOn)}
          {o.receivedQty > 0 && ` · ${formatInteger(o.receivedQty)} in`}
        </div>
      ))}
    </div>
  );
}

function PackingBlock({ sheet }: { readonly sheet: JobSheet }) {
  const pallets = sheet.palletQty > 0 ? Math.ceil(sheet.quantity / sheet.palletQty) : null;
  return (
    <div className="space-y-1.5">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <Row label="Pallet">
          {sheet.palletTypeDescription || sheet.palletTypeCode || "—"}
          {pallets !== null && (
            <span className="text-muted-foreground font-normal">
              {" "}
              · {pallets} of {formatInteger(sheet.palletQty)}
            </span>
          )}
        </Row>
        {sheet.bundled && (
          <Row label="Bundles">
            {sheet.bundleQty > 0 ? `${formatInteger(sheet.bundleQty)} each` : "Bundled"}
          </Row>
        )}
      </dl>
      {/* Room for the floor to write pallet counts in by hand. */}
      <div className="border-border h-11 rounded-sm border" />
      <div className="grid grid-cols-2 gap-2 text-[11px]">
        <WriteIn label="Total" />
        <WriteIn label="Checked" />
      </div>
    </div>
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

/** Label and value on one row, with an optional metric size after the value. */
function Row({
  label,
  children,
  metric,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly metric?: string;
}) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular">
        {children}
        {metric && <span className="text-muted-foreground ml-2 font-normal">{metric}</span>}
      </dd>
    </div>
  );
}

function RouteTable({ operations }: { readonly operations: JobSheet["operations"] }) {
  if (operations.length === 0) {
    return <p className="text-muted-foreground">No operations on this job.</p>;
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
            <td>{op.operationDescription || op.operationCode || "—"}</td>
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
