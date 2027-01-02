import type { DocketType, JobSheet } from "@rl-one/domain";
import { lineInstructions } from "@rl-one/domain/literals";
import type { ReactNode } from "react";
import { ItemFlags } from "@/components/item-flags";
import { Barcode, PrintSheet, SectionHeading } from "@/components/print/print-page";
import { DocketDrawings, InnerSleeveDrawings } from "@/components/production/docket-drawings";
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
import { cn } from "@/lib/utils";

/**
 * The job sheet (production docket) the floor works from, one letter page per job and never more
 * (a long one prints scaled down to fit). It carries what the operators need and nothing else;
 * addresses, set-up times and run speeds stay on screen. The drawings grow into room to spare, and
 * the write-in boxes take the rest.
 */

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
  readonly seeCad?: boolean;
}) {
  const inner = docket === "laminated" ? laminatedInner(sheet) : null;
  return (
    <>
      <DocketPage sheet={sheet} docket={docket} seeCad={seeCad} inner={inner} />
      {inner && (
        <>
          <div className="print-page-break" />
          <InnerSleevePage sheet={sheet} inner={inner} />
        </>
      )}
    </>
  );
}

function DocketPage({
  sheet,
  docket,
  seeCad,
  inner,
}: {
  readonly sheet: JobSheet;
  readonly docket: DocketType;
  readonly seeCad: boolean;
  readonly inner: LaminatedInner | null;
}) {
  const style = [sheet.styleNo, sheet.styleDescription].filter(Boolean).join(" ");
  const checks = checkBand(sheet);
  return (
    <Docket
      sheet={sheet}
      label={`Job sheet ${sheet.woNo}`}
      title={inner ? "Laminated · Outer box" : docketTitle(docket, sheet)}
      page={inner ? "Page 1 of 2" : undefined}
      bands={
        <>
          {checks && <Band band={checks} />}
          {docket !== "labour" && (sheet.dieCut || sheet.printed) && (
            <div className="space-y-1.5">
              {toolingBands(sheet).map((band, i) => (
                <Band key={i} band={band} />
              ))}
            </div>
          )}
          {madeOfBands(sheet, docket, inner).map((band, i) => (
            <Band key={i} band={band} />
          ))}
        </>
      }
      product={
        <>
          <ProductHeading
            name={sheet.description || sheet.partNo}
            detail={[style, fluteText(sheet)].filter(Boolean).join(" · ")}
            // A kit's parts have boards of their own.
            liner={isKit(sheet) ? null : linerTagText(sheet.board)}
          />
          <div className="mt-1.5">
            <DocketDrawings sheet={sheet} docket={docket} seeCad={seeCad} inner={inner} />
          </div>
          {itemChecks(sheet).map((check) => (
            <p
              key={check}
              className="mt-1 rounded-sm border-2 border-black px-2 py-0.5 text-[12px] font-bold"
            >
              {check}
            </p>
          ))}
          <FactsGrid
            facts={specFacts(sheet, docket, { tooling: false, hasInner: inner !== null })}
          />
        </>
      }
      route={
        <>
          {isKit(sheet) && (
            <Box title="Kit components">
              {sheet.kitComponents?.length ? (
                <KitComponents components={sheet.kitComponents} />
              ) : (
                <p className="text-[15px] font-bold">{NO_KIT_PARTS_TEXT}</p>
              )}
            </Box>
          )}
          <Box title={docket === "labour" ? "Steps" : inner ? "Outer route" : "Machine route"}>
            <RouteTable sheet={sheet} operations={outerOperations(sheet)} />
          </Box>
        </>
      }
    >
      {(docket !== "labour" || sheet.board) && (
        <Box title={inner ? "Outer board" : "Board"} grow>
          <BoardBlock board={sheet.board} job={sheet} />
        </Box>
      )}
      <Box title="Packing" grow>
        <WriteIns labels={["Total", "Checked"]} room="min-h-16">
          <Rows rows={packingRows(sheet)} />
        </WriteIns>
      </Box>
    </Docket>
  );
}

/** A laminated box's second page, for whoever makes the inner sleeve. */
function InnerSleevePage({
  sheet,
  inner,
}: {
  readonly sheet: JobSheet;
  readonly inner: LaminatedInner;
}) {
  const flute = inner.board?.fluteCode;
  return (
    <Docket
      sheet={sheet}
      label={`Job sheet ${sheet.woNo}, inner sleeve`}
      title="Laminated · Inner sleeve"
      page="Page 2 of 2"
      bands={<Band band={laminatedBand("inner", inner)} />}
      product={
        <>
          <ProductHeading
            name={`Inner sleeve for ${sheet.description || sheet.partNo}`}
            detail={flute ? `Sleeve · ${flute} flute` : "Sleeve"}
            liner={linerTagText(inner.board)}
          />
          <div className="mt-1.5">
            <InnerSleeveDrawings sheet={sheet} inner={inner} />
          </div>
          <FactsGrid facts={sleeveFacts(sheet, inner)} />
        </>
      }
      route={
        <Box title="Inner route">
          <RouteTable sheet={sheet} operations={inner.operations} />
        </Box>
      }
    >
      <Box title="Inner board" grow>
        <BoardBlock board={inner.board} />
      </Box>
      <Box title="Next: the laminator" grow>
        <WriteIns labels={["Sleeves made", "Checked"]} room="min-h-14">
          <p className="font-medium">{LAMINATOR_TEXT}</p>
        </WriteIns>
      </Box>
    </Docket>
  );
}

function Docket({
  sheet,
  label,
  title,
  page,
  bands,
  product,
  route,
  children,
}: {
  readonly sheet: JobSheet;
  readonly label: string;
  readonly title: string;
  readonly page?: string | undefined;
  readonly bands: ReactNode;
  readonly product: ReactNode;
  readonly route: ReactNode;
  readonly children: ReactNode;
}) {
  const notes = jobNotes(sheet);
  return (
    <PrintSheet label={label} className="job-sheet space-y-2 text-[12px]" onePage>
      <style>{JOB_SHEET_PRINT_CSS}</style>
      <DocketHeader sheet={sheet} title={title} subtitle={pageSubtitle(sheet, page)} />
      {bands}
      <Box>{product}</Box>
      {notes.length > 0 && (
        <Box title="Notes" warning>
          {notes.map((n, i) => (
            <p key={i} className="whitespace-pre-line">
              {n}
            </p>
          ))}
        </Box>
      )}
      {route}
      <div className="grid flex-1 grid-cols-2 gap-2.5">{children}</div>
      <footer className="text-muted-foreground flex items-end justify-between gap-4 border-t pt-1 text-[10px]">
        <span>{footerText(sheet)}</span>
        <SixteenthsChart />
      </footer>
    </PrintSheet>
  );
}

function DocketHeader({
  sheet,
  title,
  subtitle,
}: {
  readonly sheet: JobSheet;
  readonly title: string;
  readonly subtitle: string;
}) {
  const instructions = lineInstructions(sheet);
  return (
    <>
      <header className="flex items-center justify-between gap-4 border-b-2 border-foreground pb-1.5">
        <div className="min-w-0">
          <div className="text-2xl leading-tight font-bold tracking-[0.06em] uppercase">
            {pageTitle(sheet, title)}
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
        {/* The customer and their PO wrap, so a long PO never cuts the customer's name. */}
        <div className="grid grid-cols-[minmax(0,1fr)_fit-content(45%)] gap-x-6">
          <Fact label="Customer" className="line-clamp-2 text-xl leading-tight font-bold">
            {sheet.customerName ?? "Stock job"}
            {sheet.customerCode && (
              <span className="text-muted-foreground ml-2 font-mono text-base font-normal">
                {sheet.customerCode}
              </span>
            )}
          </Fact>
          <Fact label="Customer PO" className="line-clamp-2 text-xl leading-tight font-bold">
            {sheet.customerPo || "—"}
          </Fact>
        </div>
        <div className="mt-1 grid grid-cols-[auto_auto_auto_auto_auto_1fr] gap-x-6 border-t pt-1">
          {jobFacts(sheet).map(({ label, value, large, mono }) => (
            <Fact
              key={label}
              label={label}
              className={cn("truncate", large && "text-base font-semibold", mono && "font-mono")}
            >
              {value}
            </Fact>
          ))}
        </div>
      </section>
    </>
  );
}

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

function Box({
  title,
  warning,
  grow,
  children,
}: {
  readonly title?: string;
  readonly warning?: boolean;
  readonly grow?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <section
      className={cn(
        "break-inside-avoid rounded-md border px-3 py-1.5",
        grow && "flex flex-col",
        warning && "border-warning bg-warning-soft text-warning-ink",
      )}
    >
      {title && <SectionHeading>{title}</SectionHeading>}
      {children}
    </section>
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
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h2 className="min-w-0 text-base font-semibold">{name}</h2>
      <span className="text-muted-foreground max-w-[45%] shrink-0 text-right">
        {detail}
        {liner !== null && (
          <>
            {" · "}
            <span className="text-foreground font-semibold">{liner}</span>
          </>
        )}
      </span>
    </div>
  );
}

function Fact({
  label,
  className,
  children,
}: {
  readonly label: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="text-muted-foreground text-[10.5px]">{label}</div>
      <div className={cn("font-medium", className)}>{children}</div>
    </div>
  );
}

function FactsGrid({ facts }: { readonly facts: ReadonlyArray<SpecFact> }) {
  if (facts.length === 0) return null;
  return (
    <dl className="mt-2 grid grid-cols-4 gap-x-4 gap-y-1.5 border-t pt-1.5">
      {facts.map((fact) => (
        <div key={fact.key} className={cn("min-w-0", fact.wide && "col-span-2")}>
          <dt className="text-muted-foreground text-[10.5px]">{fact.label}</dt>
          <dd className="font-medium tabular">
            {fact.value || "—"}
            {fact.detail && (
              <div className="text-muted-foreground text-[10.5px] font-normal">{fact.detail}</div>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Band({ band: { label, note, facts } }: { readonly band: DocketBand }) {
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
        <dl className="flex flex-wrap gap-x-8 gap-y-1">
          {facts.map((fact, i) => (
            <div key={i} className="min-w-0">
              <dt className="text-muted-foreground text-[10.5px]">{fact.label}</dt>
              <dd className="text-[15px] font-bold">
                {fact.missing ? (
                  <span className="font-semibold italic">{fact.value}</span>
                ) : (
                  fact.value
                )}
              </dd>
            </div>
          ))}
        </dl>
        {note && <p className="mt-0.5 text-[11px] leading-snug font-semibold">{note}</p>}
      </div>
    </section>
  );
}

function BoardBlock({
  board,
  job,
}: {
  readonly board: JobSheet["board"];
  readonly job?: JobSheet;
}) {
  if (!board) {
    return (
      <p className="text-muted-foreground">{job ? noBoardText(job) : "No board on the item."}</p>
    );
  }
  return (
    <div className="flex flex-1 flex-col gap-1.5">
      <Rows rows={boardRows(board, job)} />
      <div className="border-border text-muted-foreground min-h-16 flex-1 rounded-sm border px-1.5 pt-0.5 text-[10.5px]">
        Sheets received
      </div>
      {job?.boardOrders.map((o) => (
        <div key={`${o.poNo}-${o.lineNo}`} className="text-muted-foreground text-[11px]">
          <span className="text-foreground font-mono">PO {o.poNo}</span>
          {boardOrderText(o)}
        </div>
      ))}
    </div>
  );
}

function WriteIns({
  labels,
  room,
  children,
}: {
  readonly labels: ReadonlyArray<string>;
  readonly room: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col gap-1.5">
      {children}
      <div className={cn("border-border flex-1 rounded-sm border", room)} />
      <div className="grid grid-cols-2 gap-2 text-[11px]">
        {labels.map((label) => (
          <div key={label} className="flex items-end gap-1">
            <span className="text-muted-foreground whitespace-nowrap">{label}</span>
            <span className="border-foreground/60 h-4 flex-1 border-b" />
          </div>
        ))}
      </div>
    </div>
  );
}

function Rows({ rows }: { readonly rows: ReadonlyArray<DocketRow> }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
      {rows.map(({ label, value, aside, capitals }) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular">
            {capitals ? (
              <span className="font-extrabold tracking-[0.06em] uppercase">{value}</span>
            ) : (
              value
            )}
            {aside && <span className="text-muted-foreground font-normal">{aside}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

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
  sheet,
  operations,
}: {
  readonly sheet: JobSheet;
  readonly operations: JobSheet["operations"];
}) {
  if (operations.length === 0) return <p className="font-semibold">{noStepsText(sheet)}</p>;
  const does = operationTexts(sheet);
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
