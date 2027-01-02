import {
  combinationText,
  dieCutTypeLabel,
  type SpecCharge,
  type SpecClosure,
  type SpecDetail,
  type SpecHandHoles,
  type SpecJoint,
  type SpecQtyBreak,
  type SpecRouteOp,
  type SpecShroud,
  type SpecSummary,
  type SpecVersionSummary,
  unitChoice,
  unitPer,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { itemColoursText } from "@rl-one/domain/quoting";
import type { ComponentProps, ReactNode } from "react";
import { Code } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { useAccess } from "@/lib/access";
import { useCustomerCurrency, useStandardUsdPallet } from "@/lib/customer-currency";
import { formatCadIn, formatDate, formatInteger, formatMoney, formatNumber } from "@/lib/format";
import { itemPalletPriceText } from "@/lib/pallet-charge";
import { scoresInches, scoresMm } from "@/lib/units";
import { cn } from "@/lib/utils";
import { BreakPrice, ForeignQtyBreaks } from "./break-price";
import {
  formatDimensions,
  formatSixteenths,
  gradeWithoutFlute,
  SpecStatusBadge,
} from "./spec-format";

/**
 * Read-only sections of a spec, shared by the quick-look sheet on /specs and the full
 * /specs/$specNo page. `summary` carries the names the detail only has ids for (style,
 * flute, board grade).
 */

export const jointLabel: Record<SpecJoint, string> = {
  internal: "Internal",
  external: "External",
  both: "Both",
  none: "None",
};

export const closureLabel: Record<SpecClosure, string> = {
  none: "None",
  stitch: "Stitched",
  glue: "Glued",
  stitch_and_glue: "Stitched & glued",
  either: "Stitch or glue",
  tape: "Taped",
  hot_glue: "Hot glue",
};

export const handHolesLabel: Record<SpecHandHoles, string> = {
  none: "None",
  full_cut: "Full cut",
  cut_and_creased: "Cut and creased",
  slits: "Slits",
};

export const shroudLabel: Record<SpecShroud, string> = {
  none: "None",
  base: "Base",
  top: "Top",
  both: "Base and top",
};

/** The packing a spec asks for beyond pallet and bundle quantities, in a line; "" for none. */
export const packingText = (
  p: Pick<
    SpecDetail,
    | "palletQtyFixed"
    | "labelsPerPallet"
    | "straps"
    | "maxPalletHeight16ths"
    | "overhang"
    | "shrinkWrap"
    | "shroud"
  >,
) =>
  [
    p.palletQtyFixed && "fixed quantity",
    p.labelsPerPallet > 0 && `${p.labelsPerPallet} label${p.labelsPerPallet === 1 ? "" : "s"}`,
    p.straps > 0 && `${p.straps} strap${p.straps === 1 ? "" : "s"}`,
    p.maxPalletHeight16ths > 0 && `max ${formatSixteenths(p.maxPalletHeight16ths)} high`,
    p.overhang && "overhang allowed",
    p.shrinkWrap && "shrink wrap",
    p.shroud !== "none" && `${shroudLabel[p.shroud].toLowerCase()} shroud`,
  ]
    .filter(Boolean)
    .join(" · ");

export const printLabel = {
  flexo: "Flexo",
  screen: "Screen",
  litho: "Litho",
  digital: "Digital",
  stamped: "Stamped",
} as const;

const by = (one: number, other: number) => `${formatSixteenths(one)} × ${formatSixteenths(other)}`;

const SizeLine = (props: ComponentProps<"div">) => (
  <div className="text-muted-foreground mt-1 text-xs tabular" {...props} />
);

function ScoresLine({
  name,
  scores,
}: {
  readonly name: string;
  readonly scores: ReadonlyArray<number>;
}) {
  return (
    scores.length > 0 && (
      <SizeLine>
        {name} scores {scoresInches(scores)} ({scoresMm(scores)})
      </SizeLine>
    )
  );
}

/** The headline size, big, with the blank underneath. */
export function SpecSize({ spec }: { readonly spec: SpecDetail }) {
  const out = spec.numberOutDeckle * spec.numberOutChop;
  const out2 = spec.numberOutDeckle2 * spec.numberOutChop2;
  return (
    <div className="bg-muted/40 rounded-lg border px-4 py-3">
      <div className="text-muted-foreground text-xs font-medium">Inside dimensions (L × W × D)</div>
      <div className="mt-1 text-lg font-semibold tracking-[-0.01em] tabular">
        {formatDimensions(spec.length16ths, spec.width16ths, spec.depth16ths)}
      </div>
      {(spec.blankLength16ths > 0 || spec.blankWidth16ths > 0) && (
        <SizeLine>
          {spec.partitionPieces && spec.blank2Width16ths > 0 ? "Long pieces blank" : "Blank"}{" "}
          {by(spec.blankLength16ths, spec.blankWidth16ths)}
          {out > 1 && <> · {out} out</>}
          {spec.piecesPerUnit > 0 && <> · {spec.piecesPerUnit} a unit</>}
        </SizeLine>
      )}
      {(spec.trimDeckle16ths > 0 || spec.trimChop16ths > 0) && (
        <SizeLine>
          Width trim {formatSixteenths(spec.trimDeckle16ths)} · length trim{" "}
          {formatSixteenths(spec.trimChop16ths)}
        </SizeLine>
      )}
      {spec.dieWidth16ths > 0 && spec.dieLength16ths > 0 && (
        <SizeLine>
          Finished size (die) {by(spec.dieWidth16ths, spec.dieLength16ths)} (W × L) · {out} up
        </SizeLine>
      )}
      {spec.sheetDeckle16ths > 0 && spec.sheetChop16ths > 0 && (
        <SizeLine>
          Sheet size {by(spec.sheetDeckle16ths, spec.sheetChop16ths)} (W × L)
          {spec.sheetCustom && <> · custom size</>}
        </SizeLine>
      )}
      {spec.sheetDeckle16ths > 0 &&
        spec.sheetChop16ths > 0 &&
        spec.stockBoardPartId === null &&
        (spec.orderAcross * spec.orderAlong > 1 ||
          spec.orderTrimWidth16ths > 0 ||
          spec.orderTrimLength16ths > 0) && (
          <SizeLine>
            Order sheet{" "}
            {by(
              spec.sheetDeckle16ths * spec.orderAcross + spec.orderTrimWidth16ths,
              spec.sheetChop16ths * spec.orderAlong + spec.orderTrimLength16ths,
            )}{" "}
            (W × L) · {spec.orderAcross} × {spec.orderAlong} press sheets
          </SizeLine>
        )}
      <ScoresLine name="Mill" scores={spec.millScores16ths} />
      <ScoresLine name="Cross" scores={spec.crossScores16ths} />
      {spec.crossReverseScores.length > 0 && (
        <SizeLine data-testid="reverse-scores">
          Reverse scores: {spec.crossReverseScores.length === 1 ? "line" : "lines"}{" "}
          {spec.crossReverseScores.join(", ")}
        </SizeLine>
      )}
      {(spec.blank2Length16ths > 0 || spec.blank2Width16ths > 0) && (
        <SizeLine>
          {spec.partitionPieces ? "Short pieces" : "Component 2"} blank{" "}
          {by(spec.blank2Length16ths, spec.blank2Width16ths)}
          {out2 > 1 && <> · {out2} out</>}
          {spec.sheet2Deckle16ths > 0 && spec.sheet2Chop16ths > 0 && (
            <> on {by(spec.sheet2Deckle16ths, spec.sheet2Chop16ths)} (W × L)</>
          )}
          {spec.pieces2PerUnit > 0 && <> · {spec.pieces2PerUnit} a unit</>}
        </SizeLine>
      )}
      <ScoresLine name="Component 2 mill" scores={spec.component2MillScores16ths} />
      <ScoresLine name="Component 2 cross" scores={spec.component2CrossScores16ths} />
      <ScoresLine name="Component 3 mill" scores={spec.component3MillScores16ths} />
      <ScoresLine name="Component 3 cross" scores={spec.component3CrossScores16ths} />
    </div>
  );
}

export function SpecFacts({
  spec,
  summary,
  onEditPalletPrice,
}: {
  readonly spec: SpecDetail;
  readonly summary?: SpecSummary | undefined;
  /** Changes the price per pallet, for staff who may. */
  readonly onEditPalletPrice?: (() => void) | undefined;
}) {
  const seesPrices = useAccess().can("prices.view");
  const board = summary
    ? [summary.fluteCode, gradeWithoutFlute(summary.grade, summary.fluteCode)]
        .filter(Boolean)
        .join(" · ")
    : spec.stockBoardPartId !== null
      ? "From stock"
      : spec.supplierMaterialId !== null
        ? "From a mill"
        : "";
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
      <Fact label="Style">{summary?.styleNo ? <Code>{summary.styleNo}</Code> : <None />}</Fact>
      <Fact label="Board">{board || <None />}</Fact>
      <CombinationFact spec={spec} />
      <Fact label="Joint">{jointLabel[spec.joint]}</Fact>
      <Fact label="Closure">{closureLabel[spec.closure]}</Fact>
      <Fact label="Glue flap">
        {spec.glueFlap16ths > 0 ? formatSixteenths(spec.glueFlap16ths) : <None />}
      </Fact>
      <Fact label="Die">
        {spec.dieCut ? (
          [spec.dieRef, dieCutTypeLabel[spec.dieCutType ?? "full"]].filter(Boolean).join(" · ")
        ) : (
          <None>Not die cut</None>
        )}
      </Fact>
      <Fact label="Print">
        {spec.printed ? (
          <span>
            {spec.printMethod ? printLabel[spec.printMethod] : "Printed"}
            {spec.colours.length > 0 && (
              <span className="text-muted-foreground"> · {itemColoursText(spec.colours)}</span>
            )}
          </span>
        ) : (
          <None>Plain</None>
        )}
      </Fact>
      <Fact label="Pallet">
        {spec.palletQty > 0 ? (
          <span>
            {formatInteger(spec.palletQty)}
            <span className="text-muted-foreground"> / {spec.palletTypeCode ?? "pallet"}</span>
          </span>
        ) : (
          <None />
        )}
      </Fact>
      {seesPrices && (
        <Fact label="Price per pallet">
          {spec.palletPrice === null ? (
            <None>No pallet charge</None>
          ) : (
            <PalletPriceText spec={spec} />
          )}
          {onEditPalletPrice && (
            <button
              type="button"
              aria-label="Edit price per pallet"
              onClick={onEditPalletPrice}
              className="text-info-ink relative ml-2 font-medium after:absolute after:-inset-2 hover:underline"
            >
              Edit
            </button>
          )}
        </Fact>
      )}
      <Fact label="Bundles">
        {spec.bundled && spec.bundleQty > 0 ? `${formatInteger(spec.bundleQty)} each` : <None />}
      </Fact>
      {spec.handHoles !== "none" && (
        <Fact label="Hand holes">{handHolesLabel[spec.handHoles]}</Fact>
      )}
      {packingText(spec) !== "" && (
        <Fact label="Packing" wide>
          {packingText(spec)}
        </Fact>
      )}
      <Fact label="Classification">
        {spec.classificationCode ? <Code>{spec.classificationCode}</Code> : <None />}
      </Fact>
      <Fact label="Price unit">{unitChoice(spec.priceUnitCode)}</Fact>
      <Fact label="Deliver to">
        {spec.deliveryAddressId === null ? (
          <None>Invoice address</None>
        ) : (
          [spec.deliveryAddressNumber, spec.deliveryAddressName]
            .filter((p) => p !== null && p !== "")
            .join(" · ") || `Address ${spec.deliveryAddressId}`
        )}
      </Fact>
      <Fact label="Contact">
        {spec.contactId === null ? <None /> : (spec.contactName ?? <None>Hidden</None>)}
      </Fact>
      {spec.customerRef && <Fact label="Customer ref">{spec.customerRef}</Fact>}
      {spec.altRef && <Fact label="Alt ref">{spec.altRef}</Fact>}
      {spec.boughtIn && (
        <Fact label="Supply">
          Bought in
          {spec.boughtInType === "supplier_despatch" && (
            <span className="text-muted-foreground"> · supplier ships</span>
          )}
        </Fact>
      )}
    </dl>
  );
}

/**
 * The board's linerboard combination, for production to check the board received against:
 * the item's own, else its grade's. Nothing when neither has one.
 */
function CombinationFact({ spec }: { readonly spec: SpecDetail }) {
  const combination = spec.boardCombination ?? spec.gradeBoardCombination;
  if (combination === null) return null;
  return (
    <div className="col-span-2 min-w-0 sm:col-span-3">
      <dt className="text-muted-foreground text-xs">
        Linerboard combination{" "}
        {spec.boardCombination !== null ? "(this item's own)" : "(from the board grade)"}
      </dt>
      <dd className="mt-0.5" title={combinationText(combination)}>
        {combinationText(combination)}
      </dd>
    </div>
  );
}

function Fact({
  label,
  wide = false,
  children,
}: {
  readonly label: string;
  readonly wide?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0", wide && "col-span-2")}>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-0.5 truncate">{children}</dd>
    </div>
  );
}

function None({ children = "—" }: { readonly children?: ReactNode }) {
  return <span className="text-muted-foreground/60">{children}</span>;
}

function PalletPriceText({ spec }: { readonly spec: SpecDetail }) {
  const currency = useCustomerCurrency(spec.customerCode);
  const standard = useStandardUsdPallet(currency);
  // While a standard US$ price is set, a US$ order charges that, not this one converted.
  return standard !== null && spec.palletPrice
    ? `${formatMoney(spec.palletPrice)} (standard ${formatMoney(standard)} USD) a pallet`
    : itemPalletPriceText(spec.palletPrice, currency);
}

/**
 * Quantity-break price list. Cost shows only with `costs.view`, the markup with that or
 * `margins.view`, the price only with `prices.view` (the server sends them null otherwise).
 */
export function QtyBreaks({ spec }: { readonly spec: SpecDetail }) {
  const { qtyBreaks: breaks, priceUnitCode } = spec;
  const { can } = useAccess();
  const showCosts = can("costs.view");
  const showMarkup = showCosts || can("margins.view");
  const showPrices = can("prices.view");
  if (breaks.length === 0) return <SectionEmpty>No prices set yet.</SectionEmpty>;
  if (spec.currencyCode !== "CAD") return <ForeignQtyBreaks spec={spec} />;
  const plain = "text-muted-foreground";
  const columns = [
    showCosts && {
      head: "Cost / 1,000",
      cell: (b: SpecQtyBreak) => formatMoney(b.totalCostPer1000),
      className: plain,
    },
    showMarkup && {
      head: "Markup",
      cell: (b: SpecQtyBreak) => (b.markupPct !== null ? `${formatNumber(b.markupPct)}%` : "—"),
      className: plain,
    },
    showPrices && {
      head: `Price ${priceUnitCode === "THO" ? "/ 1,000" : "each"}`,
      cell: (b: SpecQtyBreak) => <BreakPrice of={b} priceUnitCode={priceUnitCode} />,
      className: "font-medium",
    },
    showPrices && {
      head: "Min. order",
      cell: (b: SpecQtyBreak) => formatMoney(b.minOrderValue),
      className: plain,
    },
  ].filter((column) => column !== false);
  return (
    <div className="overflow-hidden rounded-lg border">
      <table className={cn("w-full text-sm", condensedTable)}>
        <thead className="bg-muted/40 text-muted-foreground text-xs">
          <tr>
            <th className="h-8 px-3 text-left font-medium">Quantity</th>
            {columns.map(({ head }) => (
              <th key={head} className="h-8 px-3 text-right font-medium">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="tabular">
          {breaks.map((b) => (
            <tr key={b.seq} className="border-t">
              <td className="h-9 px-3 font-medium">{formatInteger(b.quantity)}+</td>
              {columns.map(({ head, cell, className }) => (
                <td key={head} className={cn("h-9 px-3 text-right", className)}>
                  {cell(b)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The process route as numbered steps. */
export function RouteSteps({ route }: { readonly route: ReadonlyArray<SpecRouteOp> }) {
  if (route.length === 0)
    return <SectionEmpty>No route: production has nothing to plan.</SectionEmpty>;
  return (
    <ol className="relative space-y-0">
      {route.map((op, i) => (
        <li key={op.seq} className="relative flex gap-3 pb-3 last:pb-0">
          {i < route.length - 1 && (
            <span className="bg-border absolute top-6 bottom-0 left-[11px] w-px" aria-hidden />
          )}
          <span className="bg-muted text-muted-foreground relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular">
            {i + 1}
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex items-center gap-2 text-sm">
              {op.outsideProcessCode ? (
                // The machine only holds the step's place until somebody brings it in-house.
                <>
                  <span>{op.outsideProcess ?? op.outsideProcessCode}</span>
                  <span className="text-muted-foreground text-xs">
                    done by a supplier, in place of{" "}
                    {[op.machineCode, op.operationCode].filter(Boolean).join(" ")}
                  </span>
                </>
              ) : (
                <>
                  <Code>{op.machineCode}</Code>
                  {op.operationCode && (
                    <span className="text-muted-foreground text-xs">{op.operationCode}</span>
                  )}
                </>
              )}
              {op.piece === "inner" && (
                <span className="text-muted-foreground text-xs">· makes the inner sleeve</span>
              )}
            </div>
            <div className="text-muted-foreground mt-0.5 text-xs tabular">
              {op.setupMinutes} min setup · {formatInteger(op.runSpeed)}/h · {op.operators} crew
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function VersionList({
  specNo,
  versions,
  current,
  onSelect,
}: {
  readonly specNo: string;
  readonly versions: ReadonlyArray<SpecVersionSummary>;
  readonly current: number;
  readonly onSelect?: (versionNo: number) => void;
}) {
  const sorted = [...versions].sort((a, b) => b.versionNo - a.versionNo);
  return (
    <ul className="-mx-2 space-y-0.5">
      {sorted.map((v) => {
        const active = v.versionNo === current;
        const Row = onSelect ? "button" : "div";
        return (
          <li key={v.versionNo}>
            <Row
              {...(onSelect
                ? { type: "button" as const, onClick: () => onSelect(v.versionNo) }
                : {})}
              className={cn(
                "flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm",
                active ? "bg-muted" : onSelect && "hover:bg-muted/60",
              )}
            >
              <span className="shrink-0 font-mono text-xs font-medium">
                {itemNumber(specNo, v.versionNo)}
              </span>
              <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
                {v.versionReason || (v.versionNo === 1 ? "First version" : "No reason given")}
              </span>
              {v.stock > 0 && (
                <span className="shrink-0 text-xs tabular">{formatInteger(v.stock)} in stock</span>
              )}
              <span className="text-muted-foreground text-xs tabular">
                {formatDate(v.createdAt)}
              </span>
              <SpecStatusBadge status={v.status} />
            </Row>
          </li>
        );
      })}
    </ul>
  );
}

export function SpecCharges({
  charges,
  customerCode,
}: {
  readonly charges: ReadonlyArray<SpecCharge>;
  readonly customerCode: string | null;
}) {
  const currency = useCustomerCurrency(customerCode);
  if (charges.length === 0) return <SectionEmpty>No additional charges.</SectionEmpty>;
  return (
    <ul className="divide-border/70 -my-1.5 divide-y">
      {charges.map((c) => (
        <li key={c.id} className="py-1.5 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="truncate">{c.description}</span>
            {/* Null for users without `prices.view`. */}
            {c.price !== null && (
              <span className="font-medium tabular">
                {formatCadIn(c.price, currency)}{" "}
                <span className="text-muted-foreground text-xs font-normal">
                  {c.unitCode === "LOT" ? "once" : unitPer(c.unitCode)}
                </span>
              </span>
            )}
          </div>
          {c.amounts.length > 0 && (
            <div className="text-muted-foreground mt-0.5 text-xs tabular">
              {c.amounts
                .map((a) => `${formatInteger(a.quantity)}+ ${formatCadIn(a.amount, currency)}`)
                .join(" · ")}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function SectionTitle({
  children,
  action,
}: {
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="mb-2.5 flex items-center justify-between gap-2">
      <h3 className="text-[13px] font-semibold tracking-[-0.01em]">{children}</h3>
      {action}
    </div>
  );
}

export function SectionEmpty({ children }: { readonly children: ReactNode }) {
  return (
    <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-2.5 text-sm">
      {children}
    </p>
  );
}
