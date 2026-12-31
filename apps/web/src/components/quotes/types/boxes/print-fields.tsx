import { useAtomValue } from "@effect/atom-react";
import {
  type BoxesInputs,
  type BoxPrint,
  boxesRates,
  INK_NAME_MAX,
  MAX_PRINT_COLOURS,
  type PrintInk,
  printInks,
  type QuotingContext,
  withInks,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon, XIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { stockInksAtom } from "@/rpc/quote-workflow";
import { NumberInput } from "../../fields.tsx";
import { hasNoAmount, ToolingStateFields, withToolingState } from "../../to-confirm.tsx";
import { inkSwatch } from "./ink-swatch.ts";

/**
 * What a quote prints: a row per ink colour (its name, stock or custom, what it adds), the ink
 * coverage and the plates. Box quotes use `PrintFields`; a laminated box's outer, whose print
 * sits on the piece, uses `InkFields`.
 */

const ratesOf = (ctx: QuotingContext) => boxesRates(ctx.savedRates("boxes"));

/** Colours, ink coverage and plates (Jumbo printing, or die cut printed on the cutter). */
export function PrintFields({
  inputs,
  set,
  ctx,
}: {
  readonly inputs: BoxesInputs;
  readonly set: (patch: { readonly print: BoxPrint }) => void;
  readonly ctx: QuotingContext;
}) {
  return <InkFields print={inputs.print} onChange={(print) => set({ print })} ctx={ctx} />;
}

/** How printing is priced, for the "?" beside the row's name. */
export function PrintHelp({ ctx }: { readonly ctx: QuotingContext }) {
  const R = ratesOf(ctx);
  return (
    <p>
      Set-up {R.printSetupMinPerColour} min per colour; ink ${R.inkPerMSF}/MSF per colour at 100%
      coverage. Custom ink set-up is spread over the run. Plates are billed separately, not in the
      unit price. Printing also adds {R.printMaterialPct}% of material to the selling price.
      Swatches are a guide, not a match to the ink.
    </p>
  );
}

/** The colours by name, then the coverage and plates. */
export function InkFields({
  print,
  onChange,
  ctx,
  max = MAX_PRINT_COLOURS,
}: {
  readonly print: BoxPrint;
  readonly onChange: (print: BoxPrint) => void;
  readonly ctx: QuotingContext;
  readonly max?: number | undefined;
}) {
  const id = useId();
  const stock = useAtomValue(stockInksAtom);
  const stockNames = AsyncResult.isSuccess(stock)
    ? [...new Set(stock.value.map((c) => c.description.trim() || c.code))]
    : [];
  const seesCosts = useAccess().can("costs.view");
  const charge = seesCosts ? ratesOf(ctx).customInkSetup : 0;
  const inks = printInks(print);
  const nameId = (i: number) => `${id}-name-${i}`;
  const addId = `${id}-add`;

  // Adding a colour goes to its name; removing one leaves the keyboard on the add button.
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => {
    if (focus === null) return;
    document.getElementById(focus)?.focus();
    setFocus(null);
  }, [focus]);

  const setInks = (next: ReadonlyArray<PrintInk>) => onChange(withInks(print, next));
  const setInk = (i: number, patch: Partial<PrintInk>) =>
    setInks(inks.map((k, j) => (j === i ? { ...k, ...patch } : k)));
  // A new name drops the colour picked for the old one, which would now be wrong.
  const rename = (i: number, name: string) =>
    setInks(
      inks.map((k, j) => {
        if (j !== i) return k;
        const known = stockNames.some((s) => s.toLowerCase() === name.trim().toLowerCase());
        return { name, kind: known ? "stock" : k.kind };
      }),
    );

  return (
    <div className="@container space-y-3">
      <div className="relative space-y-1.5 compact:space-y-1">
        <div
          aria-hidden
          className={cn(ROW, "text-muted-foreground text-xs font-medium [&>span]:truncate")}
        >
          <span />
          <span>Colour</span>
          <span>Ink</span>
          <span className="hidden @md:block">Adds</span>
        </div>
        <ol aria-label="Print colours" className="space-y-1.5 compact:space-y-1">
          {inks.map((ink, i) => (
            // A colour is its place in the list: two can share a name while being typed.
            <li key={i} className={ROW}>
              <Swatch ink={ink} n={i + 1} onPick={(swatch) => setInk(i, { swatch })} />
              <Input
                id={nameId(i)}
                aria-label={`Colour ${i + 1}`}
                autoComplete="off"
                list={stockNames.length > 0 ? `${id}-stock` : undefined}
                maxLength={INK_NAME_MAX}
                placeholder="Black, PMS 186…"
                className="h-9 compact:h-7"
                value={ink.name}
                onChange={(e) => rename(i, e.target.value)}
              />
              <select
                aria-label={`Ink for colour ${i + 1}`}
                value={ink.kind}
                onChange={(e) =>
                  setInk(i, { kind: e.target.value === "custom" ? "custom" : "stock" })
                }
                className="border-input bg-background focus-visible:ring-ring/50 h-9 w-full rounded-md border px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] disabled:opacity-50 compact:h-7"
              >
                <option value="stock">Stock</option>
                <option value="custom">Custom</option>
              </select>
              <span
                className={cn(
                  "col-start-2 row-start-2 text-xs @md:col-start-4 @md:row-start-1 @md:text-sm",
                  ink.kind === "custom"
                    ? "text-warning-ink font-medium"
                    : "text-muted-foreground hidden @md:block",
                )}
              >
                {ink.kind === "stock"
                  ? "Nothing extra"
                  : charge > 0
                    ? `${formatMoney(charge)} ink set-up`
                    : "Custom ink"}
              </span>
              {inks.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground col-start-4 row-start-1 size-8 @md:col-start-5 compact:size-7"
                  aria-label={`Remove colour ${i + 1}${ink.name.trim() ? `, ${ink.name.trim()}` : ""}`}
                  onClick={() => {
                    setInks(inks.filter((_, j) => j !== i));
                    setFocus(addId);
                  }}
                >
                  <XIcon className="size-4" />
                </Button>
              )}
            </li>
          ))}
        </ol>
        {stockNames.length > 0 && (
          <datalist id={`${id}-stock`}>
            {stockNames.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        )}
        {/* Adding a colour sits level with the headings where there is room, so it costs no height. */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <Button
            id={addId}
            type="button"
            variant="link"
            size="sm"
            className="h-8 px-0 has-[>svg]:px-0 @md:absolute @md:top-0 @md:right-0 @md:h-4 @md:gap-1 @md:text-xs compact:h-7 compact:@md:h-4"
            disabled={inks.length >= max}
            title={inks.length >= max ? `At most ${max} colours` : undefined}
            onClick={() => {
              setInks([...inks, { name: "", kind: "stock" }]);
              setFocus(nameId(inks.length));
            }}
          >
            <PlusIcon />
            Add a colour
          </Button>
          <div className="flex flex-wrap items-end gap-x-3 gap-y-1 [&>div]:w-32">
            <NumberInput
              label="Ink coverage"
              suffix="%"
              min={0}
              max={100}
              value={print.coverage}
              onChange={(v) => onChange({ ...print, coverage: v ?? 0 })}
            />
            <NumberInput
              toCustomer
              label="Plates (one-time)"
              prefix="$"
              min={0}
              disabled={hasNoAmount(print)}
              value={print.plateCost}
              onChange={(v) => onChange({ ...print, plateCost: v ?? 0 })}
            />
            <ToolingStateFields
              what="Plates"
              className="w-auto!"
              value={print}
              onChange={(state) => onChange(withToolingState(print, state))}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Swatch, name, stock or custom, what it adds (under the name when narrow), remove. */
const ROW =
  "grid grid-cols-[1.5rem_minmax(0,1fr)_6rem_2rem] items-center gap-x-2 @md:grid-cols-[1.5rem_minmax(0,1fr)_7rem_8.5rem_2rem]";

/** The ink's colour on screen, and the way to pick one. Dashed with "?" while it has none. */
function Swatch({
  ink,
  n,
  onPick,
}: {
  readonly ink: PrintInk;
  readonly n: number;
  readonly onPick: (colour: string) => void;
}) {
  const { colour, note } = inkSwatch(ink);
  return (
    <label
      title={`Swatch: ${note}. A guide, not a match to the ink. Click to pick a colour.`}
      style={colour === null ? undefined : { backgroundColor: colour }}
      className={cn(
        "has-focus-visible:ring-ring/50 relative flex size-6 cursor-pointer items-center justify-center rounded-md border text-xs has-focus-visible:ring-[3px] has-disabled:cursor-default",
        colour === null ? "text-muted-foreground border-dashed" : "border-foreground/25",
      )}
    >
      {colour === null && <span aria-hidden>?</span>}
      <input
        type="color"
        aria-label={`Swatch for colour ${n}: ${note}`}
        className="absolute inset-0 size-full cursor-[inherit] opacity-0"
        value={colour ?? "#808080"}
        onChange={(e) => onPick(e.target.value)}
      />
    </label>
  );
}
