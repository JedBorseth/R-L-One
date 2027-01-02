import { LIMITS } from "@rl-one/domain";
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
  type PartitionCutting,
  type PartitionInputs,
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
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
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
import { StockSheetsCard } from "../stock-sheets-card.tsx";
import { hasNoAmount, type ToolingState, ToolingStateFields } from "../to-confirm.tsx";
import { BoardAndPrice } from "./board-and-price.tsx";
import { useStockSheetDialog } from "./choose-stock.tsx";
import { DieNumberInput } from "./die-number-input.tsx";
import { DieProcessesFields } from "./die-processes-fields.tsx";
import { fieldsOf, ratesOf, rowsOf, within } from "./fields-of.ts";
import { flagTick, withOptional } from "./flags.ts";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";
import { JobPrintSection } from "./job-print-section.tsx";
import { MachineCodeField, useMachineFedRates } from "./machine-code-field.tsx";
import { Fold, HintLink, LevelPicker, Live, Shape } from "./parts.tsx";
import { GpField, PricingField } from "./pricing.tsx";
import { startingHint } from "./starting-rate.tsx";

/**
 * Partitions (rl-erp legacy/js/templates/partition.js): cells from the box size, 40pt
 * chipboard off the roll or corrugated stock / custom sheets, machines, sheets to order.
 */

/** Inches to four places: a size from millimetres or a cell falls between sixteenths. */
const inText = (v: number) => String(r4(v));
/** A price per MSF worked out from another one, as money is shown. */
const toCents = (v: number) => Math.round(v * 100) / 100;
/** The sizes, with short labels (Trello card 58); a screen reader says `of` too. */
const SIZES = [
  { side: "L", of: "Box inside", name: "Length" },
  { side: "W", of: "Box inside", name: "Width" },
  { side: "H", of: "Partition", name: "Height" },
] as const;
/** What is said of a die's charge, kept under names that start with `die`. */
const withDieState = <T extends object>(inputs: T, die: "die" | "die2", s: ToolingState): T =>
  withOptional(
    withOptional(inputs, `${die}ToConfirm`, isFreeTooling(s.status) ? undefined : s.toConfirm),
    `${die}Status`,
    s.status,
  );

/** A new die's one-time cost, and what is said of it. */
function NewDie({
  label,
  what = label,
  title,
  state,
  onState,
  ...cost
}: {
  readonly label: string;
  /** Names the state's controls. */
  readonly what?: string;
  readonly title: string;
  readonly state: ToolingState;
  readonly onState: (state: ToolingState) => void;
  readonly value: number;
  readonly onChange: (cost: number | null) => void;
}) {
  return (
    <>
      <span className="flex items-center gap-2" title={title}>
        <span className="text-muted-foreground text-xs font-medium" aria-hidden>
          {label}
        </span>
        <NumberInput
          toCustomer
          aria-label={label}
          className="w-24"
          prefix="$"
          min={0}
          disabled={hasNoAmount(state)}
          {...cost}
        />
      </span>
      <ToolingStateFields what={what} value={state} onChange={onState} />
    </>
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
  const strips = layout.patterns.flatMap((p) => Array.from({ length: p.n }, () => p));
  const rects = strips.flatMap((p, strip) => {
    let end = 0;
    return Array.from({ length: p.long + p.short }, (_, i) => {
      const long = i < p.long;
      const len = long ? L : W;
      const at = end;
      end += len;
      return layout.run === "length"
        ? { x: strip * h, y: at, width: h, height: len, long }
        : { x: at, y: strip * h, width: len, height: h, long };
    });
  });
  return (
    <svg
      role="img"
      aria-label={`Sheet ${inText(layout.sheetW)} × ${inText(layout.sheetL)}, ${layout.sets} partitions`}
      viewBox={`-1 -1 ${layout.sheetW + 2} ${layout.sheetL + 2}`}
      className="h-28 w-auto max-w-full shrink-0"
    >
      <Shape
        x={0}
        y={0}
        width={layout.sheetW}
        height={layout.sheetL}
        className="text-muted-foreground"
        opacity={0.12}
      />
      <g className="text-foreground">
        {rects.map(({ long, ...r }) => (
          <Shape key={`${r.x}:${r.y}`} {...r} opacity={long ? 0.3 : 0.12} />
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
  const f = fieldsOf(I, (patch) => onChange({ ...I, ...patch }));
  const { set } = f;
  const sheet = within(f, "sheet");
  const custom = within(f, "custom");
  const h = useMemo(() => partitionHints(I, ctx), [I, ctx]);
  const R = h.rates;
  const g = h.geometry;
  const on = h.machinesOn;
  const chip = I.material !== "board";
  const pad = g.cell.pad;
  const firstCol = result.columns[0];
  const over = useOverLayout();
  const stock = useStockSheetDialog({
    board: I.board,
    pieces: chip ? [] : partitionStockPieces(I, R),
    rotate: true,
    readOnly,
    what: "Piece",
    onUse: (picked) => onChange(stockSheetOnPartition(I, picked)),
  });

  const setMaterial = (material: "chip" | "board") => {
    // Chipboard comes off the roll (its "stock", through the sheeter) and is die cut; corrugated
    // starts on a custom sheet and is usually slotted. Either can be changed afterwards.
    const toChip = material !== "board";
    const mode = toChip
      ? I.sheet.mode === "custom"
        ? "stock"
        : I.sheet.mode
      : chip && I.sheet.mode === "stock"
        ? "custom"
        : I.sheet.mode;
    set({
      material,
      sheet: { ...I.sheet, mode },
      sheeter: toChip,
      ...(I.cutting && toChip !== chip
        ? {
            cutting: { ...I.cutting, method: toChip ? "diecut" : "slotted" },
            slotter: !toChip,
            diecut: toChip,
          }
        : { slotter: !toChip && (!I.diecut || I.slotter) }),
    });
  };
  // How it is cut (card 121). A quote saved before it has none and keeps its prices.
  const cut = I.cutting;
  const setCut = (patch: Partial<PartitionCutting>) => {
    if (!cut) return;
    const next = { ...cut, ...patch };
    set({
      cutting: next,
      sheet: { ...I.sheet, layout: next.together ? "sets" : "pieces" },
      slotter: next.method === "slotted",
      diecut: next.method === "diecut",
    });
  };
  const dieCut = cut?.method === "diecut";
  const air = I.airCells ?? { ends: false, sides: false, width: R.airCell };
  const airCells = fieldsOf(air, (patch) => {
    const next = { ...air, ...patch };
    onChange(withOptional(I, "airCells", next.ends || next.sides ? next : undefined));
  });

  const sheetMode = I.sheet.mode;
  const layoutMode = g.mode;
  // Whole partitions on one sheet (Trello card 54): one sheet line for the set.
  const sets = I.sheet.layout === "sets" && !pad;
  const rollWidths = [0, ...R.rollWidths];
  if (!rollWidths.includes(I.sheet.rollW)) rollWidths.push(I.sheet.rollW);
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection title="Partition" hint="box size and cell count">
        {/* One line (Trello card 58), which wraps when narrow. */}
        <div className="flex flex-wrap items-end gap-2">
          <SelectInput
            label="Cells"
            options={[
              ...R.cells.map((c) => ({ value: c.name, label: c.name })),
              { value: "custom", label: "Custom…" },
            ]}
            className="min-w-[6.5rem] flex-[1.5_1_7rem]"
            {...f.of("cellType")}
          />
          {SIZES.map(({ side, of, name }) => {
            const label = (
              <>
                <span className="sr-only">{of} </span>
                {name}
              </>
            );
            // Room for about 7 characters, narrower when it must.
            const className = "min-w-[5rem] max-w-32 flex-[1_1_5.5rem]";
            return I.metric ? (
              <NumberInput
                key={side}
                label={label}
                aria-label={`${of} ${name.toLowerCase()}`}
                suffix="mm"
                className={className}
                inputClassName="pr-8 pl-2"
                {...f.num(`mm${side}`)}
              />
            ) : (
              <InchInput
                key={side}
                label={label}
                className={className}
                inputClassName="pr-5 pl-2"
                {...f.of(side)}
              />
            );
          })}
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
            <NumberInput label="Long pieces" {...custom.num("long")} />
            <NumberInput label="Short pieces" {...custom.num("short")} />
            <NumberInput
              label="Manual assembly"
              prefix="$"
              suffix="/pc"
              {...custom.num("manual")}
            />
          </FieldGrid>
        )}
        {!pad && (
          <ChipRow>
            <CheckChip
              title="A narrow empty cell at each end, so the product does not touch the box: two more short pieces"
              {...airCells.tick("ends")}
            >
              Air cells at the ends
            </CheckChip>
            <CheckChip
              title="A narrow empty cell along each side: two more long pieces"
              {...airCells.tick("sides")}
            >
              Air cells at the sides
            </CheckChip>
            {(air.ends || air.sides) && (
              <InchInput label="Air cell width" className="w-28" {...airCells.of("width")} />
            )}
          </ChipRow>
        )}
        <Live>
          Sq ft per partition <b>{g.sqft.toFixed(4)}</b>
          {!pad && h.cellSize && (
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
          title="Labour only: the full price less the material"
          {...flagTick(I, onChange, "boardSupplied")}
        >
          Customer supplies the material
        </CheckChip>
        {chip ? (
          <>
            <TextInput label="Material name" {...f.of("chipLabel")} />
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
            of={I}
            onChange={set}
            zeroIsPrice
            ctx={ctx}
            msf={firstCol?.msf ?? undefined}
            sheet={h.boardSheet}
            readOnly={readOnly}
          />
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
              {!pad && (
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
                {(!cut.together || pad) &&
                  g.parts
                    .filter((p) => p.ppu > 0)
                    .map((p) => {
                      const key = p.key === "short" ? "short" : "long";
                      const { out } = cut.dies[key];
                      return (
                        <NumberInput
                          key={p.key}
                          label={`${p.label}: number out on the die`}
                          value={out > 0 ? out : null}
                          allowBlank
                          min={0}
                          placeholder={p.lay && p.lay.up > 0 ? `auto ${p.lay.up}` : "auto"}
                          whole
                          onChange={(v) =>
                            setCut({
                              dies: { ...cut.dies, [key]: { ...cut.dies[key], out: v ?? 0 } },
                            })
                          }
                          hint={over.at(p.key, out)}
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
        <Segmented
          label="Cut from"
          value={chip && sheetMode !== "manual" ? "stock" : sheetMode}
          options={[
            ...(chip ? [] : [{ value: "custom" as const, label: "Custom sheet" }]),
            { value: "stock", label: chip ? "From the roll" : "Stock sheet" },
            { value: "manual", label: "Type in sheets to order" },
          ]}
          onChange={(mode) => {
            sheet.set({ mode });
            if (!chip && mode === "stock") stock.choose();
          }}
        />
        {!pad && !cut && (
          <Segmented
            label="Lay out"
            options={[
              { value: "sets", label: "Whole partitions on one sheet" },
              { value: "pieces", label: "Each piece on its own sheet" },
            ]}
            {...sheet.of("layout")}
          />
        )}
        {!chip && stock.dialog}
        <FieldGrid cols={3}>
          {(layoutMode === "stock" || layoutMode === "custom") && (
            <>
              <InchInput label="Stock sheet width" {...sheet.of("stockW")} />
              <InchInput label="Stock sheet length" {...sheet.of("stockL")} />
              {!chip && sheetMode === "stock" && !readOnly && (
                <div className="flex items-end">{stock.button}</div>
              )}
            </>
          )}
          {layoutMode === "roll" && (
            <>
              <SelectInput
                label="Roll width"
                value={String(I.sheet.rollW)}
                options={rollWidths.map((w) => ({
                  value: String(w),
                  label: w === 0 ? "Least trim" : `${w}"`,
                }))}
                onChange={(v) => sheet.set({ rollW: Number(v) })}
              />
              <InchInput label="Longest sheet" {...sheet.of("maxL")} />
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
              onChange={(v) => sheet.set({ sets: v ?? 0 })}
              hint={
                I.sheet.sets > 0 ? (
                  <>
                    {over.at(PARTITION_SET_KEY, I.sheet.sets)}{" "}
                    <HintLink onClick={() => sheet.set({ sets: 0 })}>
                      Use the worked-out number
                    </HintLink>
                  </>
                ) : undefined
              }
            />
          )}
          <NumberInput label="Waste" suffix="%" {...f.num("wastePct")} />
        </FieldGrid>
        <Live>
          {layoutMode === "manual" ? (
            "Type the vendor sheet and number up in Sheets, below."
          ) : g.set !== null ? (
            <div className="flex flex-wrap items-center gap-3">
              {g.set.sets > 0 && <SetSheetView layout={g.set} h={g.H} L={g.L} W={g.W} />}
              <div className="min-w-0">
                Whole partitions: <b>{h.setText || "don’t fit"}</b>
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
              const fits = h.layoutText(p);
              return (
                <div key={p.key}>
                  {p.label} {inText(p.w)} × {inText(p.l)}: <b>{fits || "doesn’t fit"}</b>
                  {fits && layoutMode === "stock" && p.lay?.custom && p.lay.trimPct > 0.05 && (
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
              return (
                <div key={k}>
                  {mc.label}{" "}
                  <b>{unitPriceText(partitionMachPerPc(mc, h.benefits, h.doubleWall))}</b>/
                  {mc.basis === "partition" || mc.basis === "sheet" ? mc.basis : "piece"} · set-up{" "}
                  <b>{formatMoney(partitionMachSetup(mc, h.benefits))}</b>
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
          <CheckChip {...f.tick("sheeter")}>Sheeter</CheckChip>
          <CheckChip {...f.tick("guillotine")}>Guillotine</CheckChip>
          {/* Otherwise Cutting decides the slotter or the die cutter (card 121). */}
          {!cut && (
            <>
              <CheckChip {...f.tick("slotter")}>Slotter</CheckChip>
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
            title="Flat $ by cell count. Untick to ship knocked down."
            {...f.tick("assembly")}
          >
            Assembly
          </CheckChip>
          {!pad && (
            <CheckChip
              title="The customer's copy gives both prices for each quantity"
              {...flagTick(I, onChange, "bothWays")}
            >
              Also price it {otherAssemblyLabel(I).toLowerCase()}
            </CheckChip>
          )}
        </ChipRow>
        {PARTITION_DIE_CUTTERS.some((k) => on[k]) && (
          <>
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
              <NewDie
                label={h.dies === 2 ? "New die, long pieces" : "New die (one-time)"}
                what="New die"
                title="0 = no charge: an existing die. A new one is billed separately."
                value={I.dieCost}
                onChange={(v) => set({ dieCost: v ?? 0 })}
                state={{ toConfirm: I.dieToConfirm, status: I.dieStatus } as ToolingState}
                onState={(s) => onChange(withDieState(I, "die", s))}
              />
              <DieNumberInput
                aria-label="Die number"
                className="w-40"
                value={I.dieRef ?? ""}
                onChange={(typed) => onChange(withOptional(I, "dieRef", typed || undefined))}
              />
              {cut && h.dies === 2 && (
                <NewDie
                  label="New die, short pieces"
                  title="Pieces cut separately can be charged a die each. 0 = an existing die."
                  value={cut.die2Cost}
                  onChange={(v) => setCut({ die2Cost: v ?? 0 })}
                  state={{ toConfirm: cut.die2ToConfirm, status: cut.die2Status } as ToolingState}
                  onState={(s) => set({ cutting: withDieState(cut, "die2", s) })}
                />
              )}
              <CheckChip
                title={`${unitPriceText(R.stripPerPc)}/piece per level`}
                {...f.tick("strip")}
              >
                Stripping
              </CheckChip>
              {I.strip && (
                <LevelPicker
                  label="Stripping difficulty"
                  levels={["Easy", "Medium", "Hard"]}
                  from={1}
                  {...f.of("stripDiff")}
                />
              )}
            </div>
            <DieProcessesFields
              value={I.dieProcesses}
              cutters={PARTITION_DIE_CUTTERS}
              onChange={(next) => onChange(withOptional(I, "dieProcesses", next))}
            />
          </>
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
            const follows = layoutMode === "manual" ? "piece" : "layout";
            const typed: PartitionOrderLine = {
              key: l.key,
              auto: false,
              sheetW: l.sheetW,
              sheetL: l.sheetL,
              up: l.up,
              oversPct: stored?.oversPct ?? null,
            };
            const line = fieldsOf(typed, (patch) =>
              set({
                orderSheets: [
                  ...I.orderSheets.filter((o) => o.key !== l.key),
                  { ...typed, ...patch },
                ],
              }),
            );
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
                    {auto ? ` · size follows the ${follows}` : ""}
                  </span>
                  {!auto && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ml-auto"
                      onClick={() => line.set({ auto: true, sheetW: 0, sheetL: 0, up: 1 })}
                    >
                      Use {follows} size
                    </Button>
                  )}
                </div>
                <FieldGrid cols={4}>
                  <InchInput label="Sheet W" {...line.of("sheetW")} />
                  <InchInput label="Sheet L" {...line.of("sheetL")} />
                  <NumberInput
                    label={l.key === PARTITION_SET_KEY ? "Partitions a sheet" : "Number up"}
                    value={l.up}
                    min={1}
                    whole
                    onChange={(v) => v !== null && v >= 1 && line.set({ up: Math.round(v) })}
                    hint={auto ? undefined : over.at(l.key, l.up)}
                  />
                  <NumberInput
                    label={cut ? "Spoilage" : "Overs"}
                    value={l.oversPct}
                    suffix="%"
                    min={0}
                    max={LIMITS.overs}
                    allowBlank
                    // The size goes on following the layout.
                    onChange={(oversPct) => line.set({ auto, oversPct })}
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
              title="Material = sheets to order (incl. overs) × $/sheet ÷ partitions"
              {...f.tick("costFromSheets")}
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

/** Corrugated only: chipboard comes off the roll. */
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
  const f = fieldsOf(s, (patch) => setS({ ...s, ...patch }));
  const c = Number(s.caliper);
  const L = s.cellsL * s.cellL + Math.max(0, s.cellsL - 1) * c;
  const W = s.cellsW * s.cellW + Math.max(0, s.cellsW - 1) * c;
  const sq = (s.sheetW * s.sheetL) / 144;
  return (
    <QuoteSection title="Helpers">
      <Fold title="Cell size → partition size" className="space-y-3">
        <FieldGrid cols={4}>
          <NumberInput label="Cells along length" {...f.num("cellsL")} />
          <NumberInput label="Cells along width" {...f.num("cellsW")} />
          <InchInput label="Cell length" {...f.of("cellL")} />
          <InchInput label="Cell width" {...f.of("cellW")} />
          <SelectInput
            label="Board caliper"
            options={[
              { value: "0.0625", label: '40pt / 0.0625"' },
              { value: "0.125", label: 'B / E 0.125"' },
              { value: "0.1875", label: 'C 0.1875"' },
              { value: "0.25", label: 'BC / DW 0.25"' },
            ]}
            className="col-span-2"
            {...f.of("caliper")}
          />
        </FieldGrid>
        <Live>
          Partition{" "}
          <b>
            {inText(L)}" × {inText(W)}"
          </b>{" "}
          ({s.cellsL * s.cellsW} cells)
        </Live>
        <Button size="sm" variant="outline" onClick={() => onUse(L, W)}>
          Use as length × width{metric ? " (mm)" : ""}
        </Button>
      </Fold>
      <Fold title="Price per M sheets → $/MSF">
        <FieldGrid cols={3}>
          <NumberInput label="$ per 1,000 sheets" prefix="$" {...f.num("priceM")} />
          <InchInput label="Sheet width" {...f.of("sheetW")} />
          <InchInput label="Sheet length" {...f.of("sheetL")} />
        </FieldGrid>
        <Live>
          Price per MSF <b>{formatMoney(sq > 0 ? s.priceM / sq : 0)}</b> ({sq.toFixed(3)} sq
          ft/sheet)
        </Live>
      </Fold>
    </QuoteSection>
  );
}

const SPEED_LABELS = { sheet: "Sheets/hr", partition: "Partitions/hr", piece: "Pieces/hr" };

export function PartitionRates({ value, onChange, ctx }: RatesEditorProps) {
  const D = useMemo(() => defaultPartitionRates(), []);
  const R = useMemo(() => mergeRates(D, value) as PartitionRateTable, [D, value]);
  const { shown, machineOf } = useMachineFedRates("partition", R);
  const ben = benefitsTotal(ctx.settings);
  const r = ratesOf(shown, D, (patch) => onChange({ ...R, ...patch }));
  const { set } = r;
  const stock = within(r, "stock");
  const chipRoll = ratesOf(R.chipRoll, D.chipRoll, (patch) =>
    set({ chipRoll: { ...R.chipRoll, ...patch } }),
  );
  const cells = rowsOf(R.cells, (next) => set({ cells: next }));

  const machineCard = (k: PartitionMachineKey) => {
    const mc = shown.machines[k];
    const from = machineOf(mc.machineCode);
    const start = D.machines[k];
    const m = ratesOf(mc, start, (patch) =>
      set({ machines: { ...R.machines, [k]: { ...R.machines[k], ...patch } } }),
    );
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
            prefix="$"
            {...m.rate("wages", { from })}
          />
          <NumberInput label="Machine $/hr" prefix="$" {...m.rate("machine", { from })} />
          <NumberInput label="Set-up hours" {...m.rate("setupHrs", { from, gives: "setup" })} />
          <NumberInput
            label="Set-up $/hr"
            hint={from ? "the wages" : startingHint(mc.setupRate, start.setupRate, "blank = wages")}
            disabled={from !== null}
            prefix="$"
            {...m.orBlank("setupRate")}
          />
          <NumberInput
            label={SPEED_LABELS[mc.basis]}
            {...m.rate("pcsHr", { from, gives: "speed" })}
          />
          <NumberInput
            label="Double wall /hr"
            hint={startingHint(mc.pcsHrDW ?? null, start.pcsHrDW ?? null, "blank = same")}
            {...m.orBlank("pcsHrDW")}
          />
          <NumberInput
            label="Fixed $/pc"
            hint="blank = from the rates"
            prefix="$"
            {...m.orBlank("perPc")}
          />
          <MachineCodeField hint="for the job route" {...m.of("machineCode")} />
        </FieldGrid>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <QuoteHint>
        Benefits from the shared settings: {(ben * 100).toFixed(2)}%. $/pc = (wages × (1 + benefits)
        + machine) ÷ speed; die cutters use their total $/hr with no benefits.
      </QuoteHint>
      <div className="grid gap-3 md:grid-cols-2">{PARTITION_MACHINE_ORDER.map(machineCard)}</div>

      <QuoteSection title="Partition rates">
        <FieldGrid cols={4}>
          <NumberInput label="Production charge / run" prefix="$" {...r.rate("productionCharge")} />
          <NumberInput
            label="Manual assembly $/hr"
            prefix="$"
            {...r.rate("manualHourly", { from: machineOf(R.manualMachineCode) })}
          />
          <NumberInput label="Stripping $/piece/level" prefix="$" {...r.rate("stripPerPc")} />
          <NumberInput label="Default gross profit" suffix="%" {...r.rate("gpPct")} />
          <NumberInput label="<5,000 column partitions" {...r.num("smallQty")} />
          <NumberInput label="Waste on the layout" suffix="%" {...r.num("wastePct")} />
          <NumberInput
            label="Stock sheet spoilage"
            hint="extra stock sheets taken; custom sheets take none"
            suffix="%"
            {...r.num("stockSpoilagePct")}
          />
          <InchInput
            label="Die trim, both sides together"
            value={R.dieTrim * 2}
            onChange={(trim) => set({ dieTrim: trim / 2 })}
          />
          <InchInput label="Air cell width" {...r.of("airCell")} />
          <NumberInput label="Metric factor (mm → in)" {...r.num("metricFactor")} />
          <InchInput label="Longest sheet off the roll" {...r.of("maxSheetL")} />
          <InchInput label="Stock sheet width" {...stock.of("w")} />
          <InchInput label="Stock sheet length" {...stock.of("l")} />
          <QField
            label="Chipboard roll widths"
            hint="inches, separated by commas"
            className="col-span-2"
          >
            <QuantityListInput aria-label="Chipboard roll widths" {...r.of("rollWidths")} />
          </QField>
          <MachineCodeField label="Assembly: RL One machine" {...r.of("manualMachineCode")} />
          <MachineCodeField
            label="Stripping: RL One machine"
            rates={false}
            {...r.of("stripMachineCode")}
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
            {...r.num("collapsedBoardsPerPiece", 1)}
          />
        </FieldGrid>
      </QuoteSection>

      <QuoteSection title="40pt chipboard" hint="$/MSF by the order's total sq ft">
        <FieldGrid cols={3}>
          <TextInput
            label="Name"
            className="col-span-2 sm:col-span-3"
            {...within(r, "chip").of("label")}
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
          <NumberInput label="Chipboard weight" suffix="lb/MSF" {...chipRoll.rate("lbPerMSF")} />
          <NumberInput
            label="Chipboard price"
            prefix="$"
            suffix="/ton"
            {...chipRoll.rate("perTon", { hint: "for ordering rolls; quotes use the $/MSF above" })}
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
            {R.cells.map((c, i) => {
              // The first row's labels head the columns.
              const heading = (label: string) => (i === 0 ? label : undefined);
              const name = <span className="flex h-9 items-center truncate text-sm">{c.name}</span>;
              const row = cells.fields(i);
              return (
                <FieldGrid key={`${i}-${c.name}`} cols={4}>
                  {i === 0 ? <QField label="Type">{name}</QField> : name}
                  <NumberInput
                    label={heading("Long")}
                    aria-label={`${c.name} long pieces`}
                    {...row.num("long")}
                  />
                  <NumberInput
                    label={heading("Short")}
                    aria-label={`${c.name} short pieces`}
                    {...row.num("short")}
                  />
                  <NumberInput
                    label={heading("Manual $")}
                    aria-label={`${c.name} manual assembly`}
                    hint={startingHint(c.manual, D.cells.find((x) => x.name === c.name)?.manual)}
                    prefix="$"
                    {...row.num("manual")}
                  />
                </FieldGrid>
              );
            })}
          </div>
        </details>
      </QuoteSection>
    </div>
  );
}
