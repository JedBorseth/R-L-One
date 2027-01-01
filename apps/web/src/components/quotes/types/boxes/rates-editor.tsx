import {
  type BoxesRates as BoxesRateTable,
  type BoxMachineRate,
  boxesRates,
  boxMachineCost,
  cutterRatesDiffer,
  defaultBoxesRates,
  inchesText,
  RATED_CUTTERS,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { type ReactNode, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  FieldGrid,
  InchInput,
  NumberInput,
  QuoteHint,
  QuoteSection,
  SelectInput,
  TextInput,
} from "../../fields.tsx";
import type { RatesEditorProps } from "../form-types.ts";
import { fedBy, MachineCodeField, useMachineFedRates } from "../machine-code-field.tsx";
import { StartingRate } from "../starting-rate.tsx";

/** The die cutters that cost a different amount an hour on another quote type, as last saved. */
function CutterRates({ ctx }: Pick<RatesEditorProps, "ctx">) {
  const differ = RATED_CUTTERS.flatMap((cutter) => cutterRatesDiffer(cutter, ctx) ?? []);
  if (differ.length === 0) return null;
  return (
    <div
      role="note"
      aria-label="Die cutter rates that differ"
      className="bg-warning-soft text-warning-ink grid gap-1 rounded-md px-3 py-2 text-sm"
    >
      <p className="font-medium">
        The same die cutter has more than one rate. Give each row its RL One machine, and one rate
        under Setup › Machines, to have one.
      </p>
      {differ.map((text) => (
        <p key={text}>{text}</p>
      ))}
    </div>
  );
}

/**
 * The boxes rate table on the Quoting rates screen (rl-erp's "B&P Hourly" and box & pad rules).
 * Values still equal to the shipped defaults say so (../starting-rate.tsx).
 */

const DEFAULTS = defaultBoxesRates();

type MachineNumber =
  | "wages"
  | "glue"
  | "dies"
  | "hydro"
  | "ink"
  | "setupHrs"
  | "pcsPerHr"
  | "smallSetupX";
const MACHINE_FIELDS: ReadonlyArray<{
  readonly key: MachineNumber;
  readonly label: string;
  /** What a row on a machine reads from Setup › Machines instead. */
  readonly from?: "rate" | "setup" | "speed";
}> = [
  { key: "wages", label: "Wages $/h", from: "rate" },
  { key: "glue", label: "Glue $/h" },
  { key: "dies", label: "Dies $/h" },
  { key: "hydro", label: "Hydro $/h", from: "rate" },
  { key: "ink", label: "Ink $/h" },
  { key: "setupHrs", label: "Set-up hrs", from: "setup" },
  { key: "pcsPerHr", label: "Pcs / hr", from: "speed" },
  { key: "smallSetupX", label: "Small set-up ×" },
];

const NO_ALLOWANCE = { l: 0, w: 0, d: 0, cal: 0 };

/** A flute the table doesn't have, started from C's figures (BC's when it is two letters). */
function AddFlute({
  listed,
  onAdd,
}: {
  readonly listed: ReadonlyArray<string>;
  readonly onAdd: (flute: string, like: string) => void;
}) {
  const [code, setCode] = useState("");
  const flute = code.trim().toUpperCase();
  // Double wall reads either way round: CB is BC's row.
  const turned = [...flute].reverse().join("");
  const taken = listed.find((f) => f === flute || f === turned);
  const like = flute.length > 1 ? "BC" : "C";
  return (
    <div className="flex flex-wrap items-end gap-2">
      <TextInput
        label="Another flute"
        value={code}
        placeholder="e.g. A"
        onChange={setCode}
        className="w-36"
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!/^[A-Z]{1,3}$/.test(flute) || taken !== undefined}
        onClick={() => {
          onAdd(flute, like);
          setCode("");
        }}
      >
        Add flute
      </Button>
      <span className="text-muted-foreground pb-2 text-xs">
        {taken !== undefined
          ? `${taken} is in the table`
          : `Starts with ${like}'s figures: change them to its own`}
      </span>
    </div>
  );
}

function Placeholder({ on, children }: { readonly on: boolean; readonly children?: ReactNode }) {
  if (!on) return children ?? null;
  return <StartingRate />;
}

export function BoxesRates({ value, onChange, ctx }: RatesEditorProps) {
  const R = useMemo(() => boxesRates(value), [value]);
  const { shown, machineOf } = useMachineFedRates("boxes", R);
  const set = (patch: Partial<BoxesRateTable>) => onChange({ ...R, ...patch });
  const setMachine = (i: number, patch: Partial<BoxMachineRate>) =>
    set({ machines: R.machines.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  const ben = Object.values(ctx.settings.benefits).reduce((a, b) => a + b, 0);
  const isDefault = (path: ReadonlyArray<string | number>) => {
    const get = (o: unknown) =>
      path.reduce<unknown>(
        (x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined),
        o,
      );
    return get(R) === get(DEFAULTS);
  };
  const rule = (
    key: keyof BoxesRateTable & string,
    label: string,
    opts: { suffix?: string; prefix?: string; hint?: string } = {},
  ) => (
    <NumberInput
      label={label}
      value={R[key] as number}
      min={0}
      prefix={opts.prefix}
      suffix={opts.suffix}
      onChange={(v) => set({ [key]: v ?? 0 } as Partial<BoxesRateTable>)}
      hint={
        isDefault([key]) &&
        key !== "truckLengthIn" &&
        key !== "smallSqft" &&
        key !== "dcGutter" &&
        key !== "dcMargin" &&
        key !== "customInkSetup" ? (
          <Placeholder on />
        ) : (
          opts.hint
        )
      }
    />
  );
  const defaultMachine = (m: BoxMachineRate) => {
    const d = DEFAULTS.machines.find((x) => x.key === m.key);
    return (
      !!d && MACHINE_FIELDS.every((f) => d[f.key] === m[f.key]) && d.pcsPerHrDW === m.pcsPerHrDW
    );
  };
  return (
    <div className="space-y-4">
      <QuoteSection
        title="Machines"
        hint={`total $/h = wages × (1 + benefits ${(ben * 100).toFixed(2)}%) + glue + dies + hydro + ink; $/pc = total ÷ pcs/hr`}
      >
        {/* Fifteen figures a machine, each its own box: wider than a laptop, so it scrolls. */}
        <div data-scroll-x="quoting-rates-machines" className="-mx-4 overflow-x-auto px-4">
          <table data-many-lines="" className="w-full min-w-[1100px] text-sm">
            <thead>
              <tr className="text-muted-foreground text-left text-xs">
                <th className="bg-card sticky left-0 z-10 py-1 pr-2 font-medium">Machine</th>
                <th className="px-1 py-1 font-medium">Worked out</th>
                {MACHINE_FIELDS.map((f) => (
                  <th key={f.key} className="px-1 py-1 text-right font-medium">
                    {f.label}
                  </th>
                ))}
                <th className="px-1 py-1 text-right font-medium">DW pcs / hr</th>
                <th className="px-1 py-1 font-medium">No benefits</th>
                <th className="min-w-36 px-1 py-1 font-medium">RL One machine</th>
                <th className="px-1 py-1 text-right font-medium">Total $/h</th>
                <th className="px-1 py-1 text-right font-medium">$/pc</th>
                <th className="py-1 pl-1 text-right font-medium">Set-up $</th>
              </tr>
            </thead>
            <tbody>
              {R.machines.map((saved, i) => {
                const m = shown.machines[i] ?? saved;
                const from = machineOf(m.machineCode);
                const c = boxMachineCost(m, ctx.settings);
                return (
                  <tr key={m.key} className="border-border/60 border-t">
                    <td className="bg-card sticky left-0 z-10 py-1.5 pr-2">
                      <span className="font-medium whitespace-nowrap">{m.label}</span>
                    </td>
                    <td className="space-x-2 px-1 py-1.5 whitespace-nowrap">
                      <span className="text-muted-foreground text-[11px]">
                        {m.basis === "sheet" ? "per sheet ÷ number up" : "per piece"}
                      </span>
                      <Placeholder on={defaultMachine(m)} />
                      {from && (
                        <span className="text-info-ink text-[11px]">rates from {from.code}</span>
                      )}
                    </td>
                    {MACHINE_FIELDS.map((f) => (
                      <td key={f.key} className="w-24 px-1 py-1.5">
                        <NumberInput
                          aria-label={`${m.label} ${f.label}`}
                          className="min-w-[4.5rem]"
                          inputClassName="px-2"
                          value={m[f.key]}
                          min={0}
                          disabled={f.from !== undefined && fedBy(from, f.from)}
                          onChange={(v) => setMachine(i, { [f.key]: v ?? 0 })}
                        />
                      </td>
                    ))}
                    <td className="w-24 px-1 py-1.5">
                      <NumberInput
                        aria-label={`${m.label} double wall pieces per hour`}
                        className="min-w-[4.5rem]"
                        inputClassName="px-2"
                        value={m.pcsPerHrDW}
                        allowBlank
                        min={0}
                        onChange={(v) => setMachine(i, { pcsPerHrDW: v && v > 0 ? v : null })}
                      />
                    </td>
                    <td className="px-1 py-1.5 text-center">
                      <input
                        type="checkbox"
                        aria-label={`${m.label}: rate is a total $/h, no benefits`}
                        className="accent-foreground size-4 align-middle"
                        checked={m.noBen}
                        disabled={from !== null}
                        onChange={(e) => setMachine(i, { noBen: e.target.checked })}
                      />
                    </td>
                    <td className="w-28 px-1 py-1.5">
                      <MachineCodeField
                        label={undefined}
                        aria-label={`${m.label} RL One machine`}
                        value={m.machineCode}
                        onChange={(machineCode) => setMachine(i, { machineCode })}
                      />
                    </td>
                    <td className="px-1 py-1.5 pt-3 text-right tabular-nums">
                      {formatMoney(c.hourly)}
                    </td>
                    <td className="px-1 py-1.5 pt-3 text-right font-medium tabular-nums">
                      {m.pcsPerHr > 0 ? unitPriceText(c.perPc) : "—"}
                    </td>
                    <td className="py-1.5 pt-3 pl-1 text-right tabular-nums">
                      {formatMoney(c.setup)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <QuoteHint>
          Set-up charge = set-up hrs × wages incl. benefits; small runs × the small set-up factor.
          Die cutters run sheets, and their $/h is usually a total: tick No benefits for one that
          is, or benefits are added to it. A row on an RL One machine takes its rates, set-up and
          speed from Setup › Machines (its hydro is the machine's overheads) and puts the step on a
          won quote's route.
        </QuoteHint>
        <CutterRates ctx={ctx} />
      </QuoteSection>

      <QuoteSection title="Small runs, waste and freight">
        <FieldGrid cols={4}>
          <NumberInput
            label="Handling $ (light)"
            prefix="$"
            min={0}
            value={R.smallRun.light}
            onChange={(v) => set({ smallRun: { ...R.smallRun, light: v ?? 0 } })}
            hint={<Placeholder on={isDefault(["smallRun", "light"])} />}
          />
          <NumberInput
            label="Handling $ (heavy)"
            prefix="$"
            min={0}
            value={R.smallRun.heavy}
            onChange={(v) => set({ smallRun: { ...R.smallRun, heavy: v ?? 0 } })}
            hint={<Placeholder on={isDefault(["smallRun", "heavy"])} />}
          />
          <SelectInput
            label="Light means"
            value={R.smallRun.rule}
            options={[
              { value: "grade", label: "SW under 32 ECT" },
              { value: "wall", label: "Every single wall" },
            ]}
            onChange={(rule) => set({ smallRun: { ...R.smallRun, rule } })}
          />
          {rule("smallSqft", "Small run under", { suffix: "sq ft" })}
          {rule("smallPriceX", "Small-run $/MSF ×")}
          {rule("wasteSmall", "Small-run waste ×")}
          {rule("wasteNormal", "Normal waste ×")}
          {rule("truckLengthIn", "Truck length", { suffix: "in", hint: "inside the trailer" })}
          {rule("truckWidthIn", "Truck width", { suffix: "in", hint: "inside the trailer" })}
          {rule("palletsHigh", "Pallets stacked high", { hint: "in the trailer" })}
        </FieldGrid>
        <FieldGrid cols={4}>
          {rule("palletWidthIn", "Pallet width", { suffix: "in" })}
          {rule("palletLengthIn", "Pallet length", { suffix: "in" })}
          {rule("palletOverhangIn", "Overhang per side", { suffix: "in" })}
          {rule("palletLoadHeightIn", "Max stack on a pallet", {
            suffix: "in",
            hint: "pieces only, not the pallet",
          })}
          {rule("bundleQtyFolded", "Bundle qty, boxes", { hint: "knocked down; 0 = none" })}
          {rule("bundleQtyFlat", "Bundle qty, flat", { hint: "pads, trays, die cut; 0 = none" })}
        </FieldGrid>
        <QuoteHint>
          Quantity per pallet, unless a quote types one: the most pieces a layer (a glued box
          knocked down, else the flat blank) within the pallet plus the overhang, times the layers
          that fit under the max stack, rounded down to whole bundles when the quote's bundle
          quantity (blank: the bundle qty here for how it ships) is set. Pallets per truck lay the
          loaded pallets on the trailer floor whichever way fits more, times pallets stacked high.
          The pallet sizes and heights are placeholders to confirm.
        </QuoteHint>
      </QuoteSection>

      <QuoteSection title="Margin, printing and extras">
        <FieldGrid cols={4}>
          {rule("printSetupMinPerColour", "Print set-up / colour", { suffix: "min" })}
          {rule("inkPerMSF", "Ink $/MSF per colour", { prefix: "$", hint: "at 100% coverage" })}
          {rule("customInkSetup", "Custom ink set-up, each", {
            prefix: "$",
            hint: "per custom colour, spread over the run like other set-up; 0 = no charge",
          })}
          {rule("printMaterialPct", "Printing: % of material", { suffix: "%" })}
          {rule("gpPct", "Starting gross profit", {
            suffix: "%",
            hint: "new box quotes and spec costing",
          })}
          {rule("bandPerPc", "Count & band", { prefix: "$", hint: "per piece" })}
          {rule("padCustomSetup", "Custom sheet, one-time", {
            prefix: "$",
            hint: "pads and die cut",
          })}
        </FieldGrid>
        {Object.entries(R.extras).map(([k, x]) => (
          <FieldGrid key={k} cols={4}>
            <NumberInput
              label={`${x.label} $ / piece`}
              prefix="$"
              min={0}
              value={x.perPc}
              onChange={(v) => set({ extras: { ...R.extras, [k]: { ...x, perPc: v ?? 0 } } })}
              hint={<Placeholder on={isDefault(["extras", k, "perPc"])} />}
            />
            <NumberInput
              label={`${x.label} set-up`}
              suffix="min"
              min={0}
              value={x.setupMin}
              onChange={(v) => set({ extras: { ...R.extras, [k]: { ...x, setupMin: v ?? 0 } } })}
              hint={x.jumboOnly ? "at the Jumbo plain wage" : undefined}
            />
          </FieldGrid>
        ))}
      </QuoteSection>

      <QuoteSection title="Die cut">
        <FieldGrid cols={4}>
          <InchInput
            label="Gap between pieces"
            value={R.dcGutter}
            onChange={(dcGutter) => set({ dcGutter })}
            hint="0 = common-line"
          />
          <InchInput
            label="Trim, both sides together"
            value={R.dcTrim}
            onChange={(dcTrim) => set({ dcTrim })}
            hint="what a new quote starts with"
          />
          {rule("stripPerPc", "Hand stripping $/pc", { prefix: "$", hint: "per difficulty level" })}
          <MachineCodeField
            label="Stripping: RL One machine"
            rates={false}
            value={R.stripMachineCode}
            onChange={(stripMachineCode) => set({ stripMachineCode })}
          />
        </FieldGrid>
      </QuoteSection>

      <QuoteSection
        title="Flute allowances"
        hint="inches added to each inside dimension, per panel · caliper converts OD ↔ ID"
      >
        <div className="-mx-4 overflow-x-auto px-4">
          <table data-many-lines="" className="w-full min-w-[420px] text-sm">
            <thead>
              <tr className="text-muted-foreground text-left text-xs">
                <th className="py-1 pr-2 font-medium">Flute</th>
                <th className="px-1 py-1 font-medium">Length</th>
                <th className="px-1 py-1 font-medium">Width</th>
                <th className="px-1 py-1 font-medium">Depth</th>
                <th className="px-1 py-1 font-medium">Caliper</th>
                <th className="py-1 pl-1">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(R.allow).map(([f, a]) => (
                <tr key={f} className="border-border/60 border-t">
                  <td className="py-1.5 pr-2 font-medium">{f}</td>
                  {(["l", "w", "d", "cal"] as const).map((k) => (
                    <td key={k} className={cn("w-28 px-1 py-1.5")}>
                      <InchInput
                        label={<span className="sr-only">{`${f} ${k}`}</span>}
                        value={a[k]}
                        onChange={(v) => set({ allow: { ...R.allow, [f]: { ...a, [k]: v } } })}
                      />
                    </td>
                  ))}
                  <td className="py-1.5 pl-1">
                    {/* The six it ships with come back when they are left out. */}
                    {!(f in DEFAULTS.allow) && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${f} flute`}
                        onClick={() => {
                          const { [f]: _, ...allow } = R.allow;
                          set({ allow });
                        }}
                      >
                        Remove
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <AddFlute
          listed={Object.keys(R.allow)}
          onAdd={(flute, like) =>
            set({ allow: { ...R.allow, [flute]: { ...(R.allow[like] ?? NO_ALLOWANCE) } } })
          }
        />
        <QuoteHint>
          A quote on a flute that isn't here takes C's allowances, or BC's on double wall, and
          warns.
        </QuoteHint>
        <QuoteHint>
          The common sheet-plant chart; check it against a measured box off the AOpack and the
          Jumbo. E.g. C flute adds {inchesText(R.allow.C?.l ?? 0)} to length and width and{" "}
          {inchesText(R.allow.C?.d ?? 0)} to depth.
        </QuoteHint>
      </QuoteSection>
      <QuoteHint>
        Benefits, FX, the US$ selling divisor, overs % and the near-break % are shared quoting
        settings, set on the Quoting settings screen.
      </QuoteHint>
    </div>
  );
}
