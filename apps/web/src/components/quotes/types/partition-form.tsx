import { type BoardSpec, LIMITS } from "@rl-one/domain";
// The partition engine's own exports are not re-exported from "@rl-one/domain/quoting" yet.
import {
  benefitsTotal,
  DIE_CUTTER_LABELS,
  defaultPartitionRates,
  intText,
  isFreeTooling,
  mergeRates,
  otherAssemblyLabel,
  PARTITION_CHIP_BRACKETS,
  PARTITION_DIE_CUTTERS,
  PARTITION_MACHINE_ORDER,
  PARTITION_SET_KEY,
  type PartitionCell,
  type PartitionCutting,
  type PartitionDieInput,
  type PartitionInputs,
  type PartitionMachine,
  type PartitionMachineKey,
  type PartitionOrderLine,
  type PartitionRates as PartitionRateTable,
  type PartitionSetLayout,
  partitionBundleQty,
  partitionHints,
  partitionMachPerPc,
  partitionMachSetup,
  partitionMm,
  partitionStockPieces,
  partitionWithCutting,
  partitionWithMetric,
  r4,
  stockSheetOnPartition,
  strippedByHand,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { type ReactNode, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { fillsBox } from "@/lib/fills-box";
import { formatMoney } from "@/lib/format";
import { BoardPicker } from "../board-picker.tsx";
import {
  CheckChip,
  ChipRow,
  FieldGrid,
  InchInput,
  NumberInput,
  QField,
  QuantityListInput,
  QuoteForm,
  QuoteHint,
  QuoteSection,
  Segmented,
  SelectInput,
  TextInput,
} from "../fields.tsx";
import { useOverLayout } from "../over-layout.tsx";
import { RollPriceLinks } from "../price-book-link.tsx";
import { StockSheetDialog, StockSheetsCard } from "../stock-sheets-card.tsx";
import { hasNoAmount, type ToolingState, ToolingStateFields } from "../to-confirm.tsx";
import { BoardAndPrice } from "./board-and-price.tsx";
import { DieNumberInput } from "./die-number-input.tsx";
import { DieProcessesFields } from "./die-processes-fields.tsx";
import { withFlag, withOptional } from "./flags.ts";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";
import { JobPrintSection } from "./job-print-section.tsx";
import { fedBy, fedHint, MachineCodeField, useMachineFedRates } from "./machine-code-field.tsx";
import { GpField, PricingField } from "./pricing.tsx";
import { startingHint } from "./starting-rate.tsx";

/**
 * Partitions (rl-erp legacy/js/templates/partition.js): cells from the box size, 40pt
 * chipboard off the roll or corrugated stock / custom sheets, machines, sheets to order.
 * The editor host draws the quantities and prices (with `PartitionPricing` under them), near
 * breaks, the stock-vs-custom suggestion and the stock sheets (`PartitionStockSheets`).
 */

/** Inches to four places: a size from millimetres or a cell falls between sixteenths. */
const inText = (v: number) => String(r4(v));
/** A price per MSF worked out from another one, as money is shown. */
const toCents = (v: number) => Math.round(v * 100) / 100;
/** A size field on the Partition line: room for about 7 characters, narrower when it must. */
const SIZE_FIELD = "min-w-[5rem] max-w-32 flex-[1_1_5.5rem]";
/**
 * Short labels on the Partition line (Trello card 58), with the full name for a screen reader:
 * "Box inside length", "Box inside width", "Partition height".
 */
const SIZE_LABELS = {
  L: (
    <>
      <span className="sr-only">Box inside </span>Length
    </>
  ),
  W: (
    <>
      <span className="sr-only">Box inside </span>Width
    </>
  ),
  H: (
    <>
      <span className="sr-only">Partition </span>Height
    </>
  ),
};
function Live({ children }: { readonly children: ReactNode }) {
  return (
    <div className="bg-muted/60 text-muted-foreground rounded-lg px-3 py-2 text-xs leading-relaxed [&_b]:text-foreground [&_b]:font-semibold [&_b]:tabular-nums">
      {children}
    </div>
  );
}

/**
 * The whole-partition sheet from above: Width across, Length down, the strips H wide and the
 * pieces on them, long pieces darker.
 */
function SetSheetView({
  layout,
  h,
  L,
  W,
}: {
  readonly layout: PartitionSetLayout;
  readonly h: number;
  readonly L: number;
  readonly W: number;
}) {
  const rects: Array<{ x: number; y: number; w: number; l: number; long: boolean }> = [];
  let strip = 0;
  for (const p of layout.patterns) {
    for (let n = 0; n < p.n; n++, strip++) {
      let at = 0;
      const pieces = [
        ...Array.from({ length: p.long }, () => ({ len: L, long: true })),
        ...Array.from({ length: p.short }, () => ({ len: W, long: false })),
      ];
      for (const piece of pieces) {
        rects.push(
          layout.run === "length"
            ? { x: strip * h, y: at, w: h, l: piece.len, long: piece.long }
            : { x: at, y: strip * h, w: piece.len, l: h, long: piece.long },
        );
        at += piece.len;
      }
    }
  }
  return (
    <svg
      role="img"
      aria-label={`Sheet ${inText(layout.sheetW)} × ${inText(layout.sheetL)}, ${layout.sets} partitions`}
      viewBox={`-1 -1 ${layout.sheetW + 2} ${layout.sheetL + 2}`}
      className="h-28 w-auto max-w-full shrink-0"
    >
      <rect
        x={0}
        y={0}
        width={layout.sheetW}
        height={layout.sheetL}
        className="text-muted-foreground"
        fill="currentColor"
        fillOpacity={0.12}
        stroke="currentColor"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
      <g className="text-foreground">
        {rects.map((r) => (
          <rect
            key={`${r.x}:${r.y}`}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.l}
            fill="currentColor"
            fillOpacity={r.long ? 0.3 : 0.12}
            stroke="currentColor"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>
    </svg>
  );
}

export function PartitionForm({
  inputs: I,
  onChange,
  ctx,
  result,
  readOnly,
}: QuoteFormProps<PartitionInputs>) {
  const set = (patch: Partial<PartitionInputs>) => onChange({ ...I, ...patch });
  const h = useMemo(() => partitionHints(I, ctx), [I, ctx]);
  const R = h.rates;
  const g = h.geometry;
  const on = h.machinesOn;
  const chip = I.material !== "board";
  const firstCol = result.columns[0];
  const over = useOverLayout();
  const [choosing, setChoosing] = useState(false);

  const setMaterial = (m: "chip" | "board") => {
    // Round 18: chipboard comes off the roll (sheeter) and is die cut; corrugated is usually slotted.
    // Chipboard's "stock" is the roll; corrugated starts on a custom sheet, not a stock one.
    const toChip = m !== "board";
    const mode = toChip
      ? I.sheet.mode === "custom"
        ? "stock"
        : I.sheet.mode
      : I.material !== "board" && I.sheet.mode === "stock"
        ? "custom"
        : I.sheet.mode;
    // Card 121: the cutting follows, as rl-erp's machines do: chipboard die cut, corrugated
    // slotted. Either can be changed under Cutting afterwards.
    const switched = toChip !== chip;
    const method = toChip ? "diecut" : "slotted";
    set({
      material: m,
      sheet: { ...I.sheet, mode },
      sheeter: toChip,
      ...(I.cutting && switched
        ? {
            cutting: { ...I.cutting, method },
            slotter: method === "slotted",
            diecut: method === "diecut",
          }
        : { slotter: toChip ? false : I.diecut ? I.slotter : true }),
    });
  };
  // Card 121: how it is cut. A quote saved before it has none and keeps its prices.
  const cut = I.cutting;
  const setCut = (patch: Partial<PartitionCutting>) => {
    if (!cut) return;
    const next = { ...cut, ...patch };
    // The sheet layout follows the pieces: together is whole partitions on one sheet.
    set({
      cutting: next,
      sheet: { ...I.sheet, layout: next.together ? "sets" : "pieces" },
      slotter: next.method === "slotted",
      diecut: next.method === "diecut",
    });
  };
  const setDie = (key: "long" | "short", patch: Partial<PartitionDieInput>) => {
    if (!cut) return;
    setCut({ dies: { ...cut.dies, [key]: { ...cut.dies[key], ...patch } } });
  };
  const dieCut = cut?.method === "diecut";
  const dieState: ToolingState = {
    ...(I.dieToConfirm ? { toConfirm: true } : {}),
    ...(I.dieStatus ? { status: I.dieStatus } : {}),
  };
  const die2State: ToolingState = {
    ...(cut?.die2ToConfirm ? { toConfirm: true } : {}),
    ...(cut?.die2Status ? { status: cut.die2Status } : {}),
  };
  const air = I.airCells ?? { ends: false, sides: false, width: R.airCell };
  const setAir = (patch: Partial<typeof air>) => {
    const next = { ...air, ...patch };
    onChange(withOptional(I, "airCells", next.ends || next.sides ? next : undefined));
  };

  const editLine = (key: string, patch: Partial<PartitionOrderLine>) => {
    const cur = h.orderLines.find((l) => l.key === key);
    if (!cur) return;
    const stored = I.orderSheets.find((o) => o.key === key);
    const oversOnly = Object.keys(patch).every((k) => k === "oversPct");
    const next: PartitionOrderLine = {
      key,
      auto: oversOnly ? (stored?.auto ?? true) : false,
      sheetW: cur.sheetW,
      sheetL: cur.sheetL,
      up: cur.up,
      oversPct: stored?.oversPct ?? null,
      ...patch,
    };
    set({ orderSheets: [...I.orderSheets.filter((o) => o.key !== key), next] });
  };
  const resetLine = (key: string) => {
    const stored = I.orderSheets.find((o) => o.key === key);
    set({
      orderSheets: [
        ...I.orderSheets.filter((o) => o.key !== key),
        { key, auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: stored?.oversPct ?? null },
      ],
    });
  };

  const cellOptions = [
    ...R.cells.map((c) => ({ value: c.name, label: c.name })),
    { value: "custom", label: "Custom…" },
  ];
  const sheetMode = I.sheet.mode;
  const layoutMode = g.mode;
  // Whole partitions on one sheet (Trello card 54): one sheet line for the set.
  const sets = I.sheet.layout === "sets" && !g.cell.pad;
  const rollOptions = [
    { value: "0", label: "Least trim" },
    ...R.rollWidths.map((w) => ({ value: String(w), label: `${w}"` })),
  ];

  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection title="Partition" hint="box size and cell count">
        {/* Trello card 58: cells, the three sizes and metric on one line; it wraps when narrow.
            The sizes show short labels; their full names are what a screen reader says. */}
        <div className="flex flex-wrap items-end gap-2">
          <SelectInput
            label="Cells"
            value={I.cellType}
            options={cellOptions}
            onChange={(cellType) => set({ cellType })}
            className="min-w-[6.5rem] flex-[1.5_1_7rem]"
          />
          {I.metric ? (
            <>
              <NumberInput
                label={SIZE_LABELS.L}
                aria-label="Box inside length"
                value={I.mmL}
                suffix="mm"
                min={0}
                onChange={(v) => set({ mmL: v ?? 0 })}
                className={SIZE_FIELD}
                inputClassName="pr-8 pl-2"
              />
              <NumberInput
                label={SIZE_LABELS.W}
                aria-label="Box inside width"
                value={I.mmW}
                suffix="mm"
                min={0}
                onChange={(v) => set({ mmW: v ?? 0 })}
                className={SIZE_FIELD}
                inputClassName="pr-8 pl-2"
              />
              <NumberInput
                label={SIZE_LABELS.H}
                aria-label="Partition height"
                value={I.mmH}
                suffix="mm"
                min={0}
                onChange={(v) => set({ mmH: v ?? 0 })}
                className={SIZE_FIELD}
                inputClassName="pr-8 pl-2"
              />
            </>
          ) : (
            <>
              <InchInput
                label={SIZE_LABELS.L}
                value={I.L}
                onChange={(L) => set({ L })}
                className={SIZE_FIELD}
                inputClassName="pr-5 pl-2"
              />
              <InchInput
                label={SIZE_LABELS.W}
                value={I.W}
                onChange={(W) => set({ W })}
                className={SIZE_FIELD}
                inputClassName="pr-5 pl-2"
              />
              <InchInput
                label={SIZE_LABELS.H}
                value={I.H}
                onChange={(H) => set({ H })}
                className={SIZE_FIELD}
                inputClassName="pr-5 pl-2"
              />
            </>
          )}
          <label
            title={`mm × ${R.metricFactor} to inches`}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 text-xs font-medium select-none"
          >
            <input
              type="checkbox"
              className="accent-foreground size-4"
              checked={I.metric}
              onChange={(e) => onChange(partitionWithMetric(I, e.target.checked, R))}
            />
            Metric (mm)
          </label>
        </div>
        {I.cellType === "custom" && (
          <FieldGrid cols={3}>
            <NumberInput
              label="Long pieces"
              value={I.custom.long}
              min={0}
              onChange={(v) => set({ custom: { ...I.custom, long: v ?? 0 } })}
            />
            <NumberInput
              label="Short pieces"
              value={I.custom.short}
              min={0}
              onChange={(v) => set({ custom: { ...I.custom, short: v ?? 0 } })}
            />
            <NumberInput
              label="Manual assembly"
              value={I.custom.manual}
              prefix="$"
              suffix="/pc"
              min={0}
              onChange={(v) => set({ custom: { ...I.custom, manual: v ?? 0 } })}
            />
          </FieldGrid>
        )}
        {!g.cell.pad && (
          <ChipRow>
            <CheckChip
              checked={air.ends}
              title="A narrow empty cell at each end, so the product does not touch the box: two more short pieces"
              onChange={(ends) => setAir({ ends })}
            >
              Air cells at the ends
            </CheckChip>
            <CheckChip
              checked={air.sides}
              title="A narrow empty cell along each side: two more long pieces"
              onChange={(sides) => setAir({ sides })}
            >
              Air cells at the sides
            </CheckChip>
            {(air.ends || air.sides) && (
              <InchInput
                label="Air cell width"
                className="w-28"
                value={air.width}
                onChange={(width) => setAir({ width })}
              />
            )}
          </ChipRow>
        )}
        <Live>
          Sq ft per partition <b>{g.sqft.toFixed(4)}</b>
          {!g.cell.pad && h.cellSize && (
            <>
              {" · "}
              <b>
                {g.cellsAlong} × {g.cellsAcross}
              </b>{" "}
              cells, about{" "}
              <b>
                {inText(h.cellSize.l)} × {inText(h.cellSize.w)}
              </b>{" "}
              in each · <b>{g.pieces}</b> pieces
              <br />
              Rule inches: large <b>{inText(g.ruleLarge)}"</b> · small <b>{inText(g.ruleSmall)}"</b>
            </>
          )}
          {I.metric && (
            <>
              <br />={" "}
              <b>
                {inText(g.L)} × {inText(g.W)} × {inText(g.H)}
              </b>{" "}
              in
            </>
          )}
        </Live>
      </QuoteSection>

      <QuoteSection
        title="Material"
        help={
          <p>
            {chip
              ? "40pt chipboard $/MSF by the order's total sq ft."
              : "Your $/MSF prices the board yourself; blank takes the price book's."}
          </p>
        }
      >
        <Segmented
          label="Material"
          value={I.material}
          options={[
            { value: "chip", label: "40pt chipboard" },
            { value: "board", label: "Corrugated SW / DW" },
          ]}
          onChange={setMaterial}
        />
        <CheckChip
          checked={I.boardSupplied === true}
          title="Labour only: the full price less the material"
          onChange={(on) => onChange(withFlag(I, "boardSupplied", on))}
        >
          Customer supplies the material
        </CheckChip>
        {chip ? (
          <>
            <TextInput
              label="Material name"
              value={I.chipLabel}
              onChange={(chipLabel) => set({ chipLabel })}
            />
            <div className="grid grid-cols-2 gap-2.5 @xl/quote-form:grid-cols-5">
              {PARTITION_CHIP_BRACKETS.map((b, i) => (
                <NumberInput
                  key={b}
                  label={`${b} sq ft`}
                  value={toCents(I.chipPrices[i] ?? 0)}
                  prefix="$"
                  min={0}
                  onChange={(v) =>
                    set({ chipPrices: I.chipPrices.map((p, j) => (j === i ? (v ?? 0) : p)) })
                  }
                />
              ))}
            </div>
            <RollPriceLinks rates="Prices on Quoting rates" />
          </>
        ) : (
          <BoardAndPrice
            price={
              !I.board.custom && (
                <NumberInput
                  label="Your $/MSF"
                  value={I.msfOverride}
                  prefix="$"
                  min={0}
                  allowBlank
                  placeholder="book"
                  onChange={(msfOverride) => set({ msfOverride })}
                />
              )
            }
          >
            <BoardPicker
              value={I.board}
              onChange={(board: BoardSpec) => set({ board })}
              ctx={ctx}
              msf={firstCol?.msf ?? undefined}
              sheet={h.boardSheet}
              supplied={I.boardSupplied === true}
              compact
              readOnly={readOnly}
            />
          </BoardAndPrice>
        )}
      </QuoteSection>

      <QuoteSection
        title="Cutting"
        hint={cut ? h.cuttingText : "quoted before slotted or die cut layouts"}
        help={
          <div className="space-y-1">
            <p>
              Slotted pieces are cut on common lines with no trim. Die cut sheets have trim all
              round the die: 0.5" each side makes a 20 × 25 die run on a 21 × 26 sheet.
            </p>
            <p>
              Together: every piece of a partition from one sheet (strips, or one die of whole
              partitions). Separately: a sheet, or a die, for each piece, each with its own number
              out. The partition is still one item with one price.
            </p>
          </div>
        }
      >
        {cut ? (
          <>
            <div className="flex flex-wrap gap-2">
              <Segmented
                label="Cut"
                value={cut.method}
                options={[
                  { value: "slotted", label: "Slotted" },
                  { value: "diecut", label: "Die cut" },
                ]}
                onChange={(method) => setCut({ method })}
              />
              {!g.cell.pad && (
                <Segmented
                  label="Pieces"
                  value={cut.together ? "together" : "separately"}
                  options={[
                    { value: "together", label: "Pieces together" },
                    { value: "separately", label: "Pieces separately" },
                  ]}
                  onChange={(v) => setCut({ together: v === "together" })}
                />
              )}
            </div>
            {dieCut && (
              <FieldGrid cols={3}>
                <InchInput
                  label="Trim (both sides together)"
                  value={cut.dieTrim * 2}
                  onChange={(trim) => setCut({ dieTrim: Math.max(0, trim) / 2 })}
                  hint="Sheet size = finished size + trim"
                />
                {(!cut.together || g.cell.pad) &&
                  g.parts
                    .filter((p) => p.ppu > 0)
                    .map((p) => {
                      const key = p.key === "short" ? "short" : "long";
                      const die = cut.dies[key];
                      const laid = p.lay && p.lay.up > 0 ? p.lay.up : null;
                      return (
                        <NumberInput
                          key={p.key}
                          label={`${p.label}: number out on the die`}
                          value={die.out > 0 ? die.out : null}
                          allowBlank
                          min={0}
                          placeholder={laid ? `auto ${laid}` : "auto"}
                          whole
                          onChange={(v) => setDie(key, { out: v && v > 0 ? Math.round(v) : 0 })}
                          hint={over.at(p.key, die.out)}
                        />
                      );
                    })}
              </FieldGrid>
            )}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-muted-foreground">
              Saved before slotted or die cut layouts: it keeps its prices, machines as ticked.
            </span>
            {!readOnly && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onChange(partitionWithCutting(I, ctx))}
              >
                Quote it slotted or die cut
              </Button>
            )}
          </div>
        )}
      </QuoteSection>

      <QuoteSection
        title="Sheet layout"
        hint={chip ? "chipboard off the roll" : "corrugated stock or custom sheets"}
        help={
          <p>
            {cut
              ? "Board is priced on the whole sheets used, with the waste on top. Stock sheets take 5% extra from stock for spoilage; sheets ordered to size and roll cuts take none."
              : "Waste is on top of the sheet area."}
          </p>
        }
      >
        {chip ? (
          <Segmented
            label="Cut from"
            value={sheetMode === "manual" ? "manual" : "stock"}
            options={[
              { value: "stock", label: "From the roll" },
              { value: "manual", label: "Type in sheets to order" },
            ]}
            onChange={(mode) => set({ sheet: { ...I.sheet, mode } })}
          />
        ) : (
          <Segmented
            label="Cut from"
            value={sheetMode}
            options={[
              { value: "custom", label: "Custom sheet" },
              { value: "stock", label: "Stock sheet" },
              { value: "manual", label: "Type in sheets to order" },
            ]}
            onChange={(mode) => {
              set({ sheet: { ...I.sheet, mode } });
              if (mode === "stock") setChoosing(true);
            }}
          />
        )}
        {!g.cell.pad && !cut && (
          <Segmented
            label="Lay out"
            value={I.sheet.layout}
            options={[
              { value: "sets", label: "Whole partitions on one sheet" },
              { value: "pieces", label: "Each piece on its own sheet" },
            ]}
            onChange={(layout) => set({ sheet: { ...I.sheet, layout } })}
          />
        )}
        {!chip && (
          <StockSheetDialog
            open={choosing}
            onOpenChange={setChoosing}
            board={I.board}
            pieces={partitionStockPieces(I, R)}
            rotate
            readOnly={readOnly}
            what="Piece"
            onUse={(sheet) => onChange(stockSheetOnPartition(I, sheet))}
          />
        )}
        <FieldGrid cols={3}>
          {(layoutMode === "stock" || layoutMode === "custom") && (
            <>
              <InchInput
                label="Stock sheet width"
                value={I.sheet.stockW}
                onChange={(stockW) => set({ sheet: { ...I.sheet, stockW } })}
              />
              <InchInput
                label="Stock sheet length"
                value={I.sheet.stockL}
                onChange={(stockL) => set({ sheet: { ...I.sheet, stockL } })}
              />
              {!chip && sheetMode === "stock" && !readOnly && (
                <div className="flex items-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setChoosing(true)}
                  >
                    Choose from stock…
                  </Button>
                </div>
              )}
            </>
          )}
          {layoutMode === "roll" && (
            <>
              <SelectInput
                label="Roll width"
                value={String(I.sheet.rollW)}
                options={
                  rollOptions.some((o) => o.value === String(I.sheet.rollW))
                    ? rollOptions
                    : [...rollOptions, { value: String(I.sheet.rollW), label: `${I.sheet.rollW}"` }]
                }
                onChange={(v) => set({ sheet: { ...I.sheet, rollW: Number(v) } })}
              />
              <InchInput
                label="Longest sheet"
                value={I.sheet.maxL}
                onChange={(maxL) => set({ sheet: { ...I.sheet, maxL } })}
              />
            </>
          )}
          {sets && layoutMode !== "manual" && (
            <NumberInput
              label={dieCut ? "Partitions a die" : "Partitions a sheet"}
              value={I.sheet.sets > 0 ? I.sheet.sets : null}
              allowBlank
              min={0}
              placeholder={g.set && g.set.sets > 0 ? `auto ${g.set.sets}` : "auto"}
              whole
              onChange={(v) => set({ sheet: { ...I.sheet, sets: v && v > 0 ? Math.round(v) : 0 } })}
              hint={
                I.sheet.sets > 0 ? (
                  <>
                    {over.at(PARTITION_SET_KEY, I.sheet.sets)}{" "}
                    <Button
                      type="button"
                      variant="link"
                      size="xs"
                      className="h-auto p-0 text-[11px]"
                      {...fillsBox}
                      onClick={() => set({ sheet: { ...I.sheet, sets: 0 } })}
                    >
                      Use the worked-out number
                    </Button>
                  </>
                ) : undefined
              }
            />
          )}
          <NumberInput
            label="Waste"
            value={I.wastePct}
            suffix="%"
            min={0}
            onChange={(v) => set({ wastePct: v ?? 0 })}
          />
        </FieldGrid>
        <Live>
          {layoutMode === "manual" ? (
            "Type the vendor sheet and number up in Sheets, below."
          ) : g.set !== null ? (
            <div className="flex flex-wrap items-center gap-3">
              {g.set.sets > 0 && <SetSheetView layout={g.set} h={g.H} L={g.L} W={g.W} />}
              <div className="min-w-0">
                Whole partitions: {h.setText ? <b>{h.setText}</b> : <b>don’t fit</b>}
                {g.set.sets > 0 && firstCol && (
                  <div>
                    {intText(firstCol.qty)} partitions ÷ {g.set.sets} a sheet ={" "}
                    <b>{intText(Math.ceil(firstCol.qty / g.set.sets - 1e-9))}</b> sheets
                  </div>
                )}
              </div>
            </div>
          ) : (
            g.parts.map((p) => {
              const t = h.layoutText(p);
              return (
                <div key={p.key}>
                  {p.label} {inText(p.w)} × {inText(p.l)}: {t ? <b>{t}</b> : <b>doesn’t fit</b>}
                  {t && layoutMode === "stock" && p.lay && p.lay.trimPct > 0.05 && p.lay.custom && (
                    <span>
                      {" "}
                      · custom sheet {inText(p.lay.custom.sheetW)} × {inText(p.lay.custom.sheetL)}
                    </span>
                  )}
                </div>
              );
            })
          )}
        </Live>
      </QuoteSection>

      <JobPrintSection inputs={I} onChange={onChange} />

      <QuoteSection
        title="Making it"
        hint="tick what the job runs on"
        help={
          <div className="space-y-0.5 tabular-nums [&_b]:text-foreground">
            {PARTITION_MACHINE_ORDER.filter((k) => on[k]).map((k) => {
              const mc = R.machines[k];
              const per =
                mc.basis === "partition" ? "partition" : mc.basis === "sheet" ? "sheet" : "piece";
              return (
                <div key={k}>
                  {mc.label}{" "}
                  <b>{unitPriceText(partitionMachPerPc(mc, h.benefits, h.doubleWall))}</b>/{per} ·
                  set-up <b>{formatMoney(partitionMachSetup(mc, h.benefits))}</b>
                  {k === "slotter" && h.slotterSetups === 2 ? " × 2 (long and short pieces)" : ""}
                  {(PARTITION_DIE_CUTTERS as ReadonlyArray<string>).includes(k) && h.dies === 2
                    ? " × 2 (a die for each piece)"
                    : ""}
                </div>
              );
            })}
            {on.strip && (
              <div>
                Stripping <b>{unitPriceText(R.stripPerPc * Math.max(1, I.stripDiff))}</b>/piece
              </div>
            )}
            <div>
              {I.assembly ? (
                <>
                  Assembly <b>{unitPriceText(g.cell.manual)}</b>/partition
                </>
              ) : (
                "Shipped knocked down (no assembly) — noted on the quote and the job"
              )}
            </div>
            <div>
              Set-up charges <b>{formatMoney(h.setupTotal)}</b> per run
            </div>
          </div>
        }
      >
        <ChipRow>
          <CheckChip checked={I.sheeter} onChange={(sheeter) => set({ sheeter })}>
            Sheeter
          </CheckChip>
          <CheckChip checked={I.guillotine} onChange={(guillotine) => set({ guillotine })}>
            Guillotine
          </CheckChip>
          {/* Card 121: Cutting decides the slotter or the die cutter. */}
          {!cut && (
            <>
              <CheckChip checked={I.slotter} onChange={(slotter) => set({ slotter })}>
                Slotter
              </CheckChip>
              <CheckChip
                checked={chip || I.diecut}
                disabled={chip}
                title={chip ? "Chipboard is always die cut" : undefined}
                onChange={(diecut) => set({ diecut })}
              >
                Die cutter{chip ? " (always for chipboard)" : ""}
              </CheckChip>
            </>
          )}
          <CheckChip
            checked={I.assembly}
            onChange={(assembly) => set({ assembly })}
            title="Flat $ by cell count. Untick to ship knocked down."
          >
            Assembly
          </CheckChip>
          {!g.cell.pad && (
            <CheckChip
              checked={I.bothWays === true}
              title="The customer's copy gives both prices for each quantity"
              onChange={(on) => onChange(withFlag(I, "bothWays", on))}
            >
              Also price it {otherAssemblyLabel(I).toLowerCase()}
            </CheckChip>
          )}
        </ChipRow>
        {PARTITION_DIE_CUTTERS.some((k) => on[k]) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Segmented
              label="Die cutter"
              value={I.dcMachine}
              options={PARTITION_DIE_CUTTERS.map((value) => ({
                value,
                label: DIE_CUTTER_LABELS[value],
              }))}
              // Flatbed and handfed sheets are stripped by hand.
              onChange={(dcMachine) => set({ dcMachine, strip: strippedByHand(dcMachine) })}
            />
            <span
              className="flex items-center gap-2"
              title="0 = no charge: an existing die. A new one is billed separately."
            >
              <span className="text-muted-foreground text-xs font-medium" aria-hidden>
                {h.dies === 2 ? "New die, long pieces" : "New die (one-time)"}
              </span>
              <NumberInput
                toCustomer
                aria-label={h.dies === 2 ? "New die, long pieces" : "New die (one-time)"}
                className="w-24"
                value={I.dieCost}
                prefix="$"
                min={0}
                disabled={hasNoAmount(dieState)}
                onChange={(v) => set({ dieCost: v ?? 0 })}
              />
            </span>
            <ToolingStateFields
              what="New die"
              value={dieState}
              onChange={(s) =>
                onChange(
                  withOptional(
                    withOptional(
                      I,
                      "dieToConfirm",
                      isFreeTooling(s.status) ? undefined : s.toConfirm,
                    ),
                    "dieStatus",
                    s.status,
                  ),
                )
              }
            />
            <DieNumberInput
              aria-label="Die number"
              className="w-40"
              value={I.dieRef ?? ""}
              onChange={(typed) => {
                const { dieRef: _, ...rest } = I;
                onChange(typed === "" ? rest : { ...rest, dieRef: typed });
              }}
            />
            {cut && h.dies === 2 && (
              <>
                <span
                  className="flex items-center gap-2"
                  title="Pieces cut separately can be charged a die each. 0 = an existing die."
                >
                  <span className="text-muted-foreground text-xs font-medium" aria-hidden>
                    New die, short pieces
                  </span>
                  <NumberInput
                    toCustomer
                    aria-label="New die, short pieces"
                    className="w-24"
                    value={cut.die2Cost}
                    prefix="$"
                    min={0}
                    disabled={hasNoAmount(die2State)}
                    onChange={(v) => setCut({ die2Cost: v ?? 0 })}
                  />
                </span>
                <ToolingStateFields
                  what="New die, short pieces"
                  value={die2State}
                  onChange={(s) =>
                    set({
                      cutting: withOptional(
                        withOptional(
                          cut,
                          "die2ToConfirm",
                          isFreeTooling(s.status) ? undefined : s.toConfirm,
                        ),
                        "die2Status",
                        s.status,
                      ),
                    })
                  }
                />
              </>
            )}
            <CheckChip
              checked={I.strip}
              onChange={(strip) => set({ strip })}
              title={`${unitPriceText(R.stripPerPc)}/piece per level`}
            >
              Stripping
            </CheckChip>
            {I.strip && (
              <Segmented
                label="Stripping difficulty"
                value={String(I.stripDiff) as "1" | "2" | "3"}
                options={[
                  { value: "1", label: "Easy" },
                  { value: "2", label: "Medium" },
                  { value: "3", label: "Hard" },
                ]}
                onChange={(v) => set({ stripDiff: Number(v) })}
              />
            )}
          </div>
        )}
        {PARTITION_DIE_CUTTERS.some((k) => on[k]) && (
          <DieProcessesFields
            value={I.dieProcesses}
            cutters={PARTITION_DIE_CUTTERS}
            onChange={(next) => onChange(withOptional(I, "dieProcesses", next))}
          />
        )}
      </QuoteSection>

      <QuoteSection
        title="Sheets"
        hint={
          layoutMode === "manual"
            ? "the vendor sheet to order and pieces per sheet"
            : "what you order, from the layout"
        }
        help={
          <p>
            {cut
              ? `Material cost: the whole sheets the quantity takes + ${g.waste}% waste. Stock sheets take ${R.stockSpoilagePct}% spoilage from stock; custom sheets and roll cuts none.`
              : I.costFromSheets
                ? "Material cost from the ordered sheets (incl. overs), $/MSF tier at the total ordered MSF."
                : `Material cost: ${g.laid ? (g.set ? "sheet area ÷ partitions a sheet, incl. trim" : "sheet area per piece incl. trim") : "piece area"} + ${g.waste}% waste. Tick “Cost from ordered sheets” to cost what you actually buy.`}
          </p>
        }
      >
        <div className="grid gap-2">
          {h.orderLines.map((l) => {
            const stored = I.orderSheets.find((o) => o.key === l.key);
            const auto = stored === undefined || stored.auto;
            const os = firstCol?.orderSheets.find((o) => o.key === l.key);
            return (
              <fieldset
                key={l.key}
                aria-label={l.label}
                className="min-w-0 space-y-1 rounded-lg border px-3 py-2"
              >
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{l.label}</span>
                  <span className="text-muted-foreground text-xs">
                    {l.boardLabel}
                    {auto
                      ? ` · size follows the ${layoutMode === "manual" ? "piece" : "layout"}`
                      : ""}
                  </span>
                  {!auto && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="ml-auto"
                      onClick={() => resetLine(l.key)}
                    >
                      Use {layoutMode === "manual" ? "piece" : "layout"} size
                    </Button>
                  )}
                </div>
                <FieldGrid cols={4}>
                  <InchInput
                    label="Sheet W"
                    value={l.sheetW}
                    onChange={(sheetW) => editLine(l.key, { sheetW })}
                  />
                  <InchInput
                    label="Sheet L"
                    value={l.sheetL}
                    onChange={(sheetL) => editLine(l.key, { sheetL })}
                  />
                  <NumberInput
                    label={l.key === PARTITION_SET_KEY ? "Partitions a sheet" : "Number up"}
                    value={l.up}
                    min={1}
                    whole
                    onChange={(v) => v !== null && v >= 1 && editLine(l.key, { up: Math.round(v) })}
                    hint={auto ? undefined : over.at(l.key, l.up)}
                  />
                  <NumberInput
                    label={cut ? "Spoilage" : "Overs"}
                    value={l.oversPct}
                    suffix="%"
                    min={0}
                    max={LIMITS.overs}
                    allowBlank
                    onChange={(oversPct) => editLine(l.key, { oversPct })}
                  />
                </FieldGrid>
                <p className="text-muted-foreground text-xs tabular-nums">
                  {os && firstCol
                    ? `${intText(firstCol.qty)} partitions${l.piecesPerUnit !== 1 ? ` × ${l.piecesPerUnit}` : ""} → ${intText(os.sheetsNet)} sheets${os.oversPct > 0 ? ` (+${os.oversPct}%${cut ? " spoilage" : ""} = ${intText(os.sheets)})` : ""}`
                    : "Add a quantity to see the sheets."}
                  {os?.yieldPct != null ? ` · yield ${Math.round(os.yieldPct)}%` : ""}
                </p>
              </fieldset>
            );
          })}
        </div>
        {!cut && (
          <ChipRow>
            <CheckChip
              checked={I.costFromSheets}
              onChange={(costFromSheets) => set({ costFromSheets })}
              title="Material = sheets to order (incl. overs) × $/sheet ÷ partitions"
            >
              Cost from ordered sheets
            </CheckChip>
          </ChipRow>
        )}
      </QuoteSection>

      <Helpers
        metric={I.metric}
        onUse={(L, W) =>
          I.metric
            ? set({ mmL: partitionMm(L, R), mmW: partitionMm(W, R) })
            : set({ L: Math.round(L * 1000) / 1000, W: Math.round(W * 1000) / 1000 })
        }
      />
    </QuoteForm>
  );
}

/** The gross profit every break takes unless it has its own, and the discount off all of them. */
export function PartitionPricing({ inputs, onChange }: QuoteFormProps<PartitionInputs>) {
  return (
    <>
      <GpField
        label="Gross profit, all breaks"
        value={inputs.gpPct}
        onChange={(gpPct) => onChange({ ...inputs, gpPct, gpByCol: {} })}
      />
      <PricingField
        label="Discount"
        max={100}
        value={inputs.discountPct}
        onChange={(v) => onChange({ ...inputs, discountPct: v ?? 0 })}
      />
      <span className="text-muted-foreground text-xs">
        Guide: 40% to a manufacturer or distributor, 50% to an end user.
      </span>
    </>
  );
}

/** Round 21: stock sheets on hand, corrugated only; chipboard comes off the roll. */
export function PartitionStockSheets({
  inputs,
  onChange,
  ctx,
  readOnly,
}: QuoteFormProps<PartitionInputs>) {
  const { rates } = useMemo(() => partitionHints(inputs, ctx), [inputs, ctx]);
  if (inputs.material !== "board") return null;
  return (
    <StockSheetsCard
      board={inputs.board}
      pieces={partitionStockPieces(inputs, rates)}
      rotate
      readOnly={readOnly}
      what="Piece"
      onUse={(sheet) => onChange(stockSheetOnPartition(inputs, sheet))}
    />
  );
}

/** rl-erp's Conv tab helpers: cell size → partition size, and $ per M sheets → $/MSF. */
function Helpers({
  metric,
  onUse,
}: {
  readonly metric: boolean;
  readonly onUse: (L: number, W: number) => void;
}) {
  const [s, setS] = useState({
    cellsL: 6,
    cellsW: 4,
    cellL: 1.5,
    cellW: 1.5,
    caliper: "0.125",
    priceM: 400,
    sheetW: 42,
    sheetL: 33,
  });
  const c = Number(s.caliper);
  const L = s.cellsL * s.cellL + Math.max(0, s.cellsL - 1) * c;
  const W = s.cellsW * s.cellW + Math.max(0, s.cellsW - 1) * c;
  const sq = (s.sheetW * s.sheetL) / 144;
  return (
    <QuoteSection title="Helpers">
      <details className="space-y-3">
        <summary className="cursor-pointer text-sm font-medium">Cell size → partition size</summary>
        <div className="mt-3 space-y-3">
          <FieldGrid cols={4}>
            <NumberInput
              label="Cells along length"
              value={s.cellsL}
              min={0}
              onChange={(v) => setS({ ...s, cellsL: v ?? 0 })}
            />
            <NumberInput
              label="Cells along width"
              value={s.cellsW}
              min={0}
              onChange={(v) => setS({ ...s, cellsW: v ?? 0 })}
            />
            <InchInput
              label="Cell length"
              value={s.cellL}
              onChange={(cellL) => setS({ ...s, cellL })}
            />
            <InchInput
              label="Cell width"
              value={s.cellW}
              onChange={(cellW) => setS({ ...s, cellW })}
            />
            <SelectInput
              label="Board caliper"
              value={s.caliper}
              options={[
                { value: "0.0625", label: '40pt / 0.0625"' },
                { value: "0.125", label: 'B / E 0.125"' },
                { value: "0.1875", label: 'C 0.1875"' },
                { value: "0.25", label: 'BC / DW 0.25"' },
              ]}
              onChange={(caliper) => setS({ ...s, caliper })}
              className="col-span-2"
            />
          </FieldGrid>
          <Live>
            Partition{" "}
            <b>
              {inText(L)}" × {inText(W)}"
            </b>{" "}
            ({s.cellsL * s.cellsW} cells)
          </Live>
          <Button type="button" size="sm" variant="outline" onClick={() => onUse(L, W)}>
            Use as length × width{metric ? " (mm)" : ""}
          </Button>
        </div>
      </details>
      <details>
        <summary className="cursor-pointer text-sm font-medium">Price per M sheets → $/MSF</summary>
        <div className="mt-3 space-y-3">
          <FieldGrid cols={3}>
            <NumberInput
              label="$ per 1,000 sheets"
              value={s.priceM}
              prefix="$"
              min={0}
              onChange={(v) => setS({ ...s, priceM: v ?? 0 })}
            />
            <InchInput
              label="Sheet width"
              value={s.sheetW}
              onChange={(sheetW) => setS({ ...s, sheetW })}
            />
            <InchInput
              label="Sheet length"
              value={s.sheetL}
              onChange={(sheetL) => setS({ ...s, sheetL })}
            />
          </FieldGrid>
          <Live>
            Price per MSF <b>{formatMoney(sq > 0 ? s.priceM / sq : 0)}</b> ({sq.toFixed(3)} sq
            ft/sheet)
          </Live>
        </div>
      </details>
    </QuoteSection>
  );
}

// ---------------------------------------------------------------------------------------
// Rates

export function PartitionRates({ value, onChange, ctx }: RatesEditorProps) {
  const D = useMemo(() => defaultPartitionRates(), []);
  const R = useMemo(() => mergeRates(D, value) as PartitionRateTable, [D, value]);
  const { shown, machineOf } = useMachineFedRates("partition", R);
  const assembler = machineOf(R.manualMachineCode);
  const ben = benefitsTotal(ctx.settings);
  const set = (patch: Partial<PartitionRateTable>) => onChange({ ...R, ...patch });
  const setMachine = (k: PartitionMachineKey, patch: Partial<PartitionMachine>) =>
    set({ machines: { ...R.machines, [k]: { ...R.machines[k], ...patch } } });
  const setCell = (i: number, patch: Partial<PartitionCell>) =>
    set({ cells: R.cells.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  return (
    <div className="space-y-4">
      <QuoteHint>
        Benefits from the shared settings: {(ben * 100).toFixed(2)}%. $/pc = (wages × (1 + benefits)
        + machine) ÷ speed; die cutters use their total $/hr with no benefits.
      </QuoteHint>
      <div className="grid gap-3 md:grid-cols-2">
        {PARTITION_MACHINE_ORDER.map((k) => {
          const mc = shown.machines[k];
          const from = machineOf(mc.machineCode);
          const dm = D.machines[k];
          const unit =
            mc.basis === "sheet"
              ? "Sheets/hr"
              : mc.basis === "partition"
                ? "Partitions/hr"
                : "Pieces/hr";
          return (
            <div key={k} className="space-y-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-baseline gap-2 text-sm">
                <span className="font-medium">{mc.label}</span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {unitPriceText(partitionMachPerPc(mc, ben, false))}/{mc.basis} · set-up{" "}
                  {formatMoney(partitionMachSetup(mc, ben))}
                </span>
              </div>
              <FieldGrid cols={2}>
                <NumberInput
                  label={mc.noBen ? "Total $/hr" : "Wages $/hr"}
                  hint={fedHint(from) ?? startingHint(mc.wages, dm.wages)}
                  disabled={from !== null}
                  value={mc.wages}
                  prefix="$"
                  min={0}
                  onChange={(v) => setMachine(k, { wages: v ?? 0 })}
                />
                <NumberInput
                  label="Machine $/hr"
                  hint={fedHint(from) ?? startingHint(mc.machine, dm.machine)}
                  disabled={from !== null}
                  value={mc.machine}
                  prefix="$"
                  min={0}
                  onChange={(v) => setMachine(k, { machine: v ?? 0 })}
                />
                <NumberInput
                  label="Set-up hours"
                  hint={
                    fedBy(from, "setup") ? fedHint(from) : startingHint(mc.setupHrs, dm.setupHrs)
                  }
                  disabled={fedBy(from, "setup")}
                  value={mc.setupHrs}
                  min={0}
                  onChange={(v) => setMachine(k, { setupHrs: v ?? 0 })}
                />
                <NumberInput
                  label="Set-up $/hr"
                  hint={
                    from ? "the wages" : startingHint(mc.setupRate, dm.setupRate, "blank = wages")
                  }
                  disabled={from !== null}
                  value={mc.setupRate}
                  prefix="$"
                  min={0}
                  allowBlank
                  onChange={(setupRate) => setMachine(k, { setupRate })}
                />
                <NumberInput
                  label={unit}
                  hint={fedBy(from, "speed") ? fedHint(from) : startingHint(mc.pcsHr, dm.pcsHr)}
                  disabled={fedBy(from, "speed")}
                  value={mc.pcsHr}
                  min={0}
                  onChange={(v) => setMachine(k, { pcsHr: v ?? 0 })}
                />
                <NumberInput
                  label="Double wall /hr"
                  hint={startingHint(mc.pcsHrDW ?? null, dm.pcsHrDW ?? null, "blank = same")}
                  value={mc.pcsHrDW ?? null}
                  min={0}
                  allowBlank
                  onChange={(pcsHrDW) => setMachine(k, { pcsHrDW })}
                />
                <NumberInput
                  label="Fixed $/pc"
                  hint="blank = from the rates"
                  value={mc.perPc}
                  prefix="$"
                  min={0}
                  allowBlank
                  onChange={(perPc) => setMachine(k, { perPc })}
                />
                <MachineCodeField
                  hint="for the job route"
                  value={mc.machineCode}
                  onChange={(machineCode) => setMachine(k, { machineCode })}
                />
              </FieldGrid>
            </div>
          );
        })}
      </div>

      <QuoteSection title="Partition rates">
        <FieldGrid cols={4}>
          <NumberInput
            label="Production charge / run"
            hint={startingHint(R.productionCharge, D.productionCharge)}
            value={R.productionCharge}
            prefix="$"
            min={0}
            onChange={(v) => set({ productionCharge: v ?? 0 })}
          />
          <NumberInput
            label="Manual assembly $/hr"
            hint={fedHint(assembler) ?? startingHint(R.manualHourly, D.manualHourly)}
            disabled={assembler !== null}
            value={shown.manualHourly}
            prefix="$"
            min={0}
            onChange={(v) => set({ manualHourly: v ?? 0 })}
          />
          <NumberInput
            label="Stripping $/piece/level"
            hint={startingHint(R.stripPerPc, D.stripPerPc)}
            value={R.stripPerPc}
            prefix="$"
            min={0}
            onChange={(v) => set({ stripPerPc: v ?? 0 })}
          />
          <NumberInput
            label="Default gross profit"
            hint={startingHint(R.gpPct, D.gpPct)}
            value={R.gpPct}
            suffix="%"
            min={0}
            onChange={(v) => set({ gpPct: v ?? 0 })}
          />
          <NumberInput
            label="<5,000 column partitions"
            value={R.smallQty}
            min={0}
            onChange={(v) => set({ smallQty: v ?? 0 })}
          />
          <NumberInput
            label="Waste on the layout"
            value={R.wastePct}
            suffix="%"
            min={0}
            onChange={(v) => set({ wastePct: v ?? 0 })}
          />
          <NumberInput
            label="Stock sheet spoilage"
            hint="extra stock sheets taken; custom sheets take none"
            value={R.stockSpoilagePct}
            suffix="%"
            min={0}
            onChange={(v) => set({ stockSpoilagePct: v ?? 0 })}
          />
          <InchInput
            label="Die trim, both sides together"
            value={R.dieTrim * 2}
            onChange={(trim) => set({ dieTrim: trim / 2 })}
          />
          <InchInput
            label="Air cell width"
            value={R.airCell}
            onChange={(airCell) => set({ airCell })}
          />
          <NumberInput
            label="Metric factor (mm → in)"
            value={R.metricFactor}
            min={0}
            onChange={(v) => set({ metricFactor: v ?? 0 })}
          />
          <InchInput
            label="Longest sheet off the roll"
            value={R.maxSheetL}
            onChange={(maxSheetL) => set({ maxSheetL })}
          />
          <InchInput
            label="Stock sheet width"
            value={R.stock.w}
            onChange={(w) => set({ stock: { ...R.stock, w } })}
          />
          <InchInput
            label="Stock sheet length"
            value={R.stock.l}
            onChange={(l) => set({ stock: { ...R.stock, l } })}
          />
          <QField
            label="Chipboard roll widths"
            hint="inches, separated by commas"
            className="col-span-2"
          >
            <QuantityListInput
              aria-label="Chipboard roll widths"
              value={R.rollWidths}
              onChange={(rollWidths) => set({ rollWidths })}
            />
          </QField>
          <MachineCodeField
            label="Assembly: RL One machine"
            value={R.manualMachineCode}
            onChange={(manualMachineCode) => set({ manualMachineCode })}
          />
          <MachineCodeField
            label="Stripping: RL One machine"
            rates={false}
            value={R.stripMachineCode}
            onChange={(stripMachineCode) => set({ stripMachineCode })}
          />
        </FieldGrid>
      </QuoteSection>

      <QuoteSection
        title="Partition pallets"
        hint="assembled partitions, collapsed flat, in bundles"
        help={
          <p>
            A collapsed partition is (long + short pieces) × boards per piece × the board caliper
            thick. The pallet, its overhang and the stack height are the box quotes&apos; (Box
            rates).
          </p>
        }
      >
        <FieldGrid cols={4}>
          <NumberInput
            label="Partitions in a bundle"
            hint={startingHint(R.bundleQty, D.bundleQty, "a multiple of 5")}
            value={R.bundleQty}
            min={5}
            onChange={(v) => v !== null && set({ bundleQty: partitionBundleQty(v) })}
          />
          <NumberInput
            label="Collapsed: boards per piece"
            hint="1 = the pieces lie flat on one another"
            value={R.collapsedBoardsPerPiece}
            min={0}
            onChange={(v) => set({ collapsedBoardsPerPiece: v ?? 1 })}
          />
        </FieldGrid>
      </QuoteSection>

      <QuoteSection title="40pt chipboard" hint="$/MSF by the order's total sq ft">
        <FieldGrid cols={3}>
          <TextInput
            label="Name"
            value={R.chip.label}
            onChange={(label) => set({ chip: { ...R.chip, label } })}
            className="col-span-2 sm:col-span-3"
          />
          {PARTITION_CHIP_BRACKETS.map((b, i) => (
            <NumberInput
              key={b}
              label={`${b} sq ft`}
              hint={startingHint(R.chip.prices[i], D.chip.prices[i])}
              value={toCents(R.chip.prices[i] ?? 0)}
              prefix="$"
              suffix="/MSF"
              min={0}
              onChange={(v) =>
                set({
                  chip: {
                    ...R.chip,
                    prices: PARTITION_CHIP_BRACKETS.map((_, j) =>
                      j === i ? (v ?? 0) : (R.chip.prices[j] ?? 0),
                    ),
                  },
                })
              }
            />
          ))}
          <NumberInput
            label="Chipboard weight"
            hint={startingHint(R.chipRoll.lbPerMSF, D.chipRoll.lbPerMSF)}
            value={R.chipRoll.lbPerMSF}
            suffix="lb/MSF"
            min={0}
            onChange={(v) => set({ chipRoll: { ...R.chipRoll, lbPerMSF: v ?? 0 } })}
          />
          <NumberInput
            label="Chipboard price"
            hint={startingHint(
              R.chipRoll.perTon,
              D.chipRoll.perTon,
              "for ordering rolls; quotes use the $/MSF above",
            )}
            value={R.chipRoll.perTon}
            prefix="$"
            suffix="/ton"
            min={0}
            onChange={(v) => set({ chipRoll: { ...R.chipRoll, perTon: v ?? 0 } })}
          />
        </FieldGrid>
        <QuoteHint>
          Chipboard is bought off the roll by weight ({R.chipRoll.tonLbs.toLocaleString("en-CA")} lb
          a ton). A won partition lists the rolls to order and raises their roll PO, priced per ton
          of 2,000 lb.
        </QuoteHint>
      </QuoteSection>

      <QuoteSection title="Thickness for the cell size" hint="inches">
        <FieldGrid cols={4}>
          {Object.keys(D.cal).map((k) => (
            <NumberInput
              key={k}
              label={k === "chip" ? "40pt chipboard" : `${k} flute`}
              value={R.cal[k] ?? 0}
              min={0}
              onChange={(v) => set({ cal: { ...R.cal, [k]: v ?? 0 } })}
            />
          ))}
        </FieldGrid>
        <QuoteHint>Corrugated uses the boxes' flute calipers when those have been saved.</QuoteHint>
      </QuoteSection>

      <QuoteSection title="Cell types" hint="pieces and manual assembly $">
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            {R.cells.length} cell types
          </summary>
          <div className="mt-3 space-y-2">
            {R.cells.map((c, i) => (
              <FieldGrid key={`${i}-${c.name}`} cols={4}>
                {i === 0 ? (
                  <QField label="Type">
                    <span className="flex h-9 items-center truncate text-sm">{c.name}</span>
                  </QField>
                ) : (
                  <span className="flex h-9 items-center truncate text-sm">{c.name}</span>
                )}
                <NumberInput
                  label={i === 0 ? "Long" : undefined}
                  aria-label={`${c.name} long pieces`}
                  value={c.long}
                  min={0}
                  onChange={(v) => setCell(i, { long: v ?? 0 })}
                />
                <NumberInput
                  label={i === 0 ? "Short" : undefined}
                  aria-label={`${c.name} short pieces`}
                  value={c.short}
                  min={0}
                  onChange={(v) => setCell(i, { short: v ?? 0 })}
                />
                <NumberInput
                  label={i === 0 ? "Manual $" : undefined}
                  aria-label={`${c.name} manual assembly`}
                  hint={startingHint(c.manual, D.cells.find((x) => x.name === c.name)?.manual)}
                  value={c.manual}
                  prefix="$"
                  min={0}
                  onChange={(v) => setCell(i, { manual: v ?? 0 })}
                />
              </FieldGrid>
            ))}
          </div>
        </details>
      </QuoteSection>
    </div>
  );
}
