import type { DocketType, JobSheet, SpecClosure, SpecJoint } from "@rl-one/domain";
import type { ReactNode } from "react";
import {
  AddressBlock,
  Barcode,
  Letterhead,
  PrintSheet,
  SectionHeading,
} from "@/components/print/print-page";
import { closureLabel, jointLabel, printLabel } from "@/components/specs/spec-detail";
import { formatDate, formatInteger, formatNumber } from "@/lib/format";
import { describePartNo, scoresInches, scoresMm, sizeInches, sizeMm } from "@/lib/units";
import { cn } from "@/lib/utils";

/**
 * The job sheet (production docket) the floor works from, one letter page per job: what to
 * make (spec, sizes, scores), for whom, how many, on which machines and when, the board it
 * needs, packing, and the notes. Every size shows inches and millimetres. The five docket
 * layouts differ in the spec block; the rest is shared.
 */

export const docketLabel: Record<DocketType, string> = {
  box: "Box docket",
  laminated: "Laminated docket",
  labour: "Labour docket",
  pad_die_cut: "Pad / die cut docket",
  partition: "Partition docket",
};

export const docketTypes: ReadonlyArray<DocketType> = [
  "box",
  "laminated",
  "labour",
  "pad_die_cut",
  "partition",
];

/** Blank write-in boxes for the pallet counts the floor fills in by hand. */
const PALLET_BOXES = 10;

export function JobSheetDocument({
  sheet,
  docket = sheet.docketType,
}: {
  readonly sheet: JobSheet;
  readonly docket?: DocketType;
}) {
  const specRef =
    sheet.specNo !== null ? `${sheet.specNo}.${String(sheet.versionNo ?? 1).padStart(3, "0")}` : "";
  return (
    <PrintSheet label={`Job sheet ${sheet.woNo}`} className="space-y-2 text-[12px]">
      <Letterhead
        title={docketLabel[docket]}
        subtitle={sheet.jobSheetPrintedAt ? "Reprint" : "Job sheet"}
      >
        <div className="mt-1 flex items-end justify-end gap-4">
          <Barcode value={String(sheet.woNo)} className="h-12 w-40" />
        </div>
      </Letterhead>

      {/* Job and order */}
      <section className="grid grid-cols-4 gap-x-4 gap-y-1.5 rounded-md border px-3 py-2">
        <Fact label="Job no." big mono>
          {sheet.woNo}
        </Fact>
        <Fact label="Quantity" big>
          {formatInteger(sheet.quantity)}
        </Fact>
        <Fact label="Due" big>
          {formatDate(sheet.dueOn)}
        </Fact>
        <Fact label="Order" mono>
          {sheet.orderNo !== null ? `${sheet.orderNo}/${sheet.lineNo}` : "Stock job"}
        </Fact>
        <Fact label="Spec" mono>
          {specRef || sheet.partNo}
        </Fact>
        <Fact label="Ordered">{formatDate(sheet.orderDate)}</Fact>
        <Fact label="Customer PO">{sheet.customerPo || "—"}</Fact>
        <Fact label="Customer ref">{sheet.customerRef || sheet.deliveryRef || "—"}</Fact>
      </section>

      {/* Customer */}
      <section className="grid grid-cols-2 gap-4 px-1">
        <div>
          <SectionHeading>
            Customer
            {sheet.customerCode && <span className="ml-2 font-mono">{sheet.customerCode}</span>}
          </SectionHeading>
          <AddressBlock address={sheet.invoiceAddress} empty={sheet.customerName ?? "Stock job"} />
        </div>
        <div>
          <SectionHeading>Deliver to</SectionHeading>
          <AddressBlock address={sheet.deliveryAddress ?? sheet.invoiceAddress} />
        </div>
      </section>

      {/* What to make */}
      <Box title="Product">
        <div className="mb-1 text-sm font-semibold">{sheet.description || sheet.partNo}</div>
        <SpecBlock sheet={sheet} docket={docket} />
      </Box>

      <div className="grid grid-cols-2 gap-3">
        <Box title="Board">
          <BoardBlock sheet={sheet} />
        </Box>
        <Box title="Print and packing">
          <PackingBlock sheet={sheet} />
        </Box>
      </div>

      <Box title="Machine route">
        <RouteTable sheet={sheet} />
      </Box>

      {(sheet.specialRequirements.trim() || sheet.orderInstructions.trim()) && (
        <Box title="Special instructions" tone="warning">
          {sheet.specialRequirements.trim() && (
            <p className="whitespace-pre-wrap">{sheet.specialRequirements}</p>
          )}
          {sheet.orderInstructions.trim() && (
            <p className="mt-1 whitespace-pre-wrap">Order: {sheet.orderInstructions}</p>
          )}
        </Box>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Box title="Notes">
          {sheet.jobNotes.trim() ? (
            <p className="whitespace-pre-wrap">{sheet.jobNotes}</p>
          ) : (
            <p className="text-muted-foreground">None.</p>
          )}
        </Box>
        <Box title="Pallet counts">
          <div className="grid grid-cols-5 gap-1">
            {Array.from({ length: PALLET_BOXES }, (_, i) => (
              <div key={i} className="border-border h-6 rounded-sm border px-1 text-[10px]">
                <span className="text-muted-foreground">{i + 1}</span>
              </div>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
            <WriteIn label="Final count" />
            <WriteIn label="Checked by" />
          </div>
        </Box>
      </div>

      <footer className="text-muted-foreground flex justify-between border-t pt-1 text-[10px]">
        <span>
          Job {sheet.woNo} · raised {formatDate(sheet.createdAt)}
          {sheet.jobSheetPrintedAt && ` · first printed ${formatDate(sheet.jobSheetPrintedAt)}`}
        </span>
        <span>Sizes in inches, millimetres in brackets (1″ = 25.4 mm)</span>
      </footer>
    </PrintSheet>
  );
}

function Box({
  title,
  tone,
  children,
}: {
  readonly title: string;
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
      <SectionHeading>{title}</SectionHeading>
      {children}
    </section>
  );
}

function Fact({
  label,
  big,
  mono,
  children,
}: {
  readonly label: string;
  readonly big?: boolean;
  readonly mono?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="text-muted-foreground text-[10.5px]">{label}</div>
      <div
        className={cn(
          "truncate font-medium",
          big && "text-base font-semibold",
          mono && "font-mono",
        )}
      >
        {children}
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

/** Label and value on one row, with an optional metric line under the value. */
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

const sizeNames: Record<DocketType, readonly [string, string, string]> = {
  box: ["Length", "Width", "Depth"],
  laminated: ["Length", "Width", "Depth"],
  labour: ["Length", "Width", "Depth"],
  pad_die_cut: ["Length", "Width", "Depth"],
  partition: ["Length", "Height", "Depth"],
};

function SpecBlock({ sheet, docket }: { readonly sheet: JobSheet; readonly docket: DocketType }) {
  const dims = [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
  const names = sizeNames[docket];
  const style = [sheet.styleNo, sheet.styleDescription].filter(Boolean).join(" · ");
  const numberUp = sheet.numberOutDeckle * sheet.numberOutChop;
  const scoreLabels =
    docket === "partition"
      ? (["Slots", "Cross scores"] as const)
      : docket === "pad_die_cut"
        ? (["Scores", "Cross scores"] as const)
        : (["Mill scores", "Cross scores"] as const);
  return (
    <div className="grid grid-cols-[1.1fr_1fr] gap-x-6">
      <dl className="grid grid-cols-[auto_1fr] content-start gap-x-3 gap-y-0.5">
        <Row label="Style">{style || "—"}</Row>
        <Row label="Flute">{sheet.fluteCode ?? "—"}</Row>
        {dims.map((d, i) =>
          d > 0 || i < 2 ? (
            <Row key={names[i]} label={names[i] ?? ""} metric={d > 0 ? `${toMmText(d)}` : ""}>
              {d > 0 ? `${sizeInches([d])}` : "—"}
            </Row>
          ) : null,
        )}
        {docket !== "pad_die_cut" && docket !== "labour" && (
          <>
            <Row label="Joint">{jointLabel[sheet.joint as SpecJoint] ?? sheet.joint}</Row>
            <Row label="Closure">{closureLabel[sheet.closure as SpecClosure] ?? sheet.closure}</Row>
            {sheet.glueFlap16ths > 0 && (
              <Row label="Glue flap" metric={toMmText(sheet.glueFlap16ths)}>
                {sizeInches([sheet.glueFlap16ths])}
              </Row>
            )}
          </>
        )}
        {(sheet.dieCut || docket === "pad_die_cut") && (
          <Row label="Die">{sheet.dieCut ? sheet.dieRef || "Die cut, no die ref" : "No die"}</Row>
        )}
        {docket === "laminated" && <Row label="Laminate">See notes for the face sheet</Row>}
      </dl>
      <dl className="grid grid-cols-[auto_1fr] content-start gap-x-3 gap-y-0.5">
        <Row label="Blank (W × L)" metric={sizeMm([sheet.blankWidth16ths, sheet.blankLength16ths])}>
          {sheet.blankWidth16ths > 0 || sheet.blankLength16ths > 0
            ? sizeInches([sheet.blankWidth16ths, sheet.blankLength16ths])
            : "—"}
        </Row>
        <Row label="Number out">
          {numberUp > 1 ? `${sheet.numberOutDeckle} × ${sheet.numberOutChop} = ${numberUp}` : "1"}
        </Row>
        <Row label={scoreLabels[0]} metric={scoresMm(sheet.millScores16ths)}>
          {scoresInches(sheet.millScores16ths) || "None"}
        </Row>
        <Row label={scoreLabels[1]} metric={scoresMm(sheet.crossScores16ths)}>
          {scoresInches(sheet.crossScores16ths) || "None"}
        </Row>
      </dl>
    </div>
  );
}

const toMmText = (sixteenths: number) => sizeMm([sixteenths]);

function BoardBlock({ sheet }: { readonly sheet: JobSheet }) {
  const board = sheet.board;
  if (!board) return <p className="text-muted-foreground">No board on the spec.</p>;
  const size = [board.sheetDeckle16ths, board.sheetChop16ths];
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <Row label="Grade">
          {board.grade}
          {board.fluteCode ? ` · ${board.fluteCode} flute` : ""}
        </Row>
        <Row label={board.source === "stock" ? "Stock sheet" : "Supplier"}>
          {board.source === "stock"
            ? (board.partNo ?? "—")
            : `${board.supplierName ?? board.supplierCode ?? "—"}`}
        </Row>
        <Row label="Sheet size" metric={board.sheetDeckle16ths > 0 ? sizeMm(size) : ""}>
          {board.sheetDeckle16ths > 0 ? sizeInches(size) : "—"}
        </Row>
        <Row label="Sheets needed">
          {formatInteger(board.sheetsRequired)}
          <span className="text-muted-foreground ml-2 font-normal">
            {board.numberUp} up · {formatNumber(board.totalFt2)} ft²
          </span>
        </Row>
        {sheet.issuedQty !== 0 && <Row label="Issued so far">{formatInteger(sheet.issuedQty)}</Row>}
      </dl>
      {sheet.boardOrders.length > 0 && (
        <table className="w-full text-[11px]">
          <thead className="text-muted-foreground text-left">
            <tr>
              <th className="font-medium">PO</th>
              <th className="font-medium">Board ordered</th>
              <th className="text-right font-medium">Qty</th>
              <th className="text-right font-medium">Due</th>
            </tr>
          </thead>
          <tbody>
            {sheet.boardOrders.map((o) => (
              <tr key={`${o.poNo}-${o.lineNo}`} className="border-t align-top">
                <td className="font-mono">{o.poNo}</td>
                <td>
                  {o.supplierName}
                  <div className="text-muted-foreground">
                    {o.partNo ? describePartNo(o.partNo) : o.description}
                  </div>
                </td>
                <td className="text-right tabular">
                  {formatInteger(o.quantity)}
                  {o.receivedQty > 0 && (
                    <div className="text-muted-foreground">in {formatInteger(o.receivedQty)}</div>
                  )}
                </td>
                <td className="text-right">{formatDate(o.dueOn)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function PackingBlock({ sheet }: { readonly sheet: JobSheet }) {
  const pallets = sheet.palletQty > 0 ? Math.ceil(sheet.quantity / sheet.palletQty) : null;
  const bundlesPerPallet =
    sheet.bundled && sheet.bundleQty > 0 && sheet.palletQty > 0
      ? Math.floor(sheet.palletQty / sheet.bundleQty)
      : null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
      <Row label="Printed">
        {sheet.printed
          ? [
              sheet.printMethod
                ? (printLabel[sheet.printMethod as keyof typeof printLabel] ?? sheet.printMethod)
                : "Yes",
              sheet.colours.length > 0
                ? `${sheet.colours.length} colour${sheet.colours.length === 1 ? "" : "s"}`
                : null,
            ]
              .filter(Boolean)
              .join(" · ")
          : "No"}
      </Row>
      {sheet.printed && <Row label="Print plate">{sheet.printRef || "—"}</Row>}
      {sheet.printed && sheet.colours.length > 0 && (
        <Row label="Colours">{sheet.colours.join(", ")}</Row>
      )}
      <Row label="Pallet">{sheet.palletTypeDescription || sheet.palletTypeCode || "—"}</Row>
      <Row label="Per pallet">{sheet.palletQty > 0 ? formatInteger(sheet.palletQty) : "—"}</Row>
      {sheet.bundled && (
        <Row label="Bundles">
          {sheet.bundleQty > 0 ? `${formatInteger(sheet.bundleQty)} each` : "Bundled"}
          {bundlesPerPallet !== null && ` · ${bundlesPerPallet} per pallet`}
        </Row>
      )}
      <Row label="Pallets">{pallets !== null ? formatInteger(pallets) : "—"}</Row>
    </dl>
  );
}

function RouteTable({ sheet }: { readonly sheet: JobSheet }) {
  if (sheet.operations.length === 0) {
    return <p className="text-muted-foreground">No machine operations on this job.</p>;
  }
  return (
    <table className="w-full text-[11.5px]">
      <thead className="text-muted-foreground text-left">
        <tr>
          <th className="w-6 font-medium">#</th>
          <th className="font-medium">Machine</th>
          <th className="font-medium">Operation</th>
          <th className="text-right font-medium">Planned</th>
          <th className="text-right font-medium">Qty</th>
          <th className="text-right font-medium">Set-up</th>
          <th className="text-right font-medium">Run/h</th>
          <th className="text-right font-medium">Hours</th>
          <th className="w-28 pl-3 font-medium">Done / initials</th>
        </tr>
      </thead>
      <tbody>
        {sheet.operations.map((op, i) => (
          <tr key={op.seq} className="border-t">
            <td>{i + 1}</td>
            <td>
              <span className="font-mono font-medium">{op.machineCode}</span>
              {op.machineDescription && (
                <span className="text-muted-foreground"> {op.machineDescription}</span>
              )}
            </td>
            <td>{op.operationDescription || op.operationCode || "—"}</td>
            <td className="text-right whitespace-nowrap">{formatDate(op.plannedOn)}</td>
            <td className="text-right tabular">{formatInteger(op.plannedQty)}</td>
            <td className="text-right tabular">{op.setupMinutes} min</td>
            <td className="text-right tabular">{formatInteger(op.runSpeed)}</td>
            <td className="text-right tabular">{formatNumber(op.estimatedHours)}</td>
            <td className="pl-3">
              {op.completedAt ? (
                `Done ${formatDate(op.completedAt)}`
              ) : (
                <span className="border-foreground/60 inline-block h-4 w-full border-b" />
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
