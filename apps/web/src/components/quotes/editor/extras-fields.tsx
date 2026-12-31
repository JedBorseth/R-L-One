import { useAtomValue } from "@effect/atom-react";
import type { QuoteTypeId } from "@rl-one/domain";
import {
  type BaseInputs,
  extraTicks,
  intText,
  MAX_PRICE_EXTRAS,
  outsideProcessOf,
  PRICE_EXTRA_CHOICES,
  PRICE_EXTRA_LABEL_MAX,
  PRICE_EXTRA_SUPPLIER_MAX,
  type PriceExtra,
  priceExtraLabel,
  type QuotingContext,
  withExtraTick,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ChevronDownIcon, PlusIcon, XIcon } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { cadTwin } from "@/lib/price-twin";
import { queryIf } from "@/rpc/allowed";
import { outsideProcessesAtom } from "@/rpc/outwork";
import { suppliersAtom } from "@/rpc/suppliers";
import { CheckChip, NumberInput, QuoteForm, QuoteSection, Segmented } from "../fields";
import { withOptional } from "../types/flags";

const KINDS: ReadonlyArray<{ readonly value: PriceExtra["kind"]; readonly label: string }> = [
  { value: "outside", label: "Outside work" },
  { value: "bought_in", label: "Bought-in part" },
];
const PER: ReadonlyArray<{ readonly value: PriceExtra["per"]; readonly label: string }> = [
  { value: "piece", label: "a piece" },
  { value: "order", label: "an order" },
];
const CURRENCIES = [
  { value: "CAD", label: "CA$" },
  { value: "USD", label: "US$" },
] as const;
const PRICED = [
  { value: "markup", label: "With margin" },
  { value: "cost", label: "At cost" },
] as const;

/**
 * What goes in the unit price beside the job itself (docs/quoting.md, "Extras"): handholes and
 * count & band at the Boxes rates, and typed lines for outside work and bought-in parts. The same
 * section, in the same place, on every quote type and on an item's costing.
 */
export function ExtrasFields({
  quoteType,
  inputs,
  onChange,
  ctx,
  readOnly,
}: {
  readonly quoteType: QuoteTypeId;
  readonly inputs: BaseInputs;
  readonly onChange: (inputs: BaseInputs) => void;
  readonly ctx: QuotingContext;
  readonly readOnly: boolean;
}) {
  const ticks = extraTicks(quoteType, inputs, ctx);
  const list = inputs.priceExtras ?? [];
  const { canCall } = useAccess();
  const processes = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("listReferenceCodes"), () => outsideProcessesAtom)),
    () => null,
  );
  const suppliers = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("listSuppliers"), () => suppliersAtom)),
    () => null,
  );
  const suppliersId = useId();
  const set = (next: ReadonlyArray<PriceExtra>) => {
    const { priceExtras: _, ...rest } = inputs;
    onChange(next.length === 0 ? rest : { ...rest, priceExtras: next });
  };
  const change = (i: number, patch: Partial<PriceExtra>) =>
    set(list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  /** A detail most extras leave out: blank takes it off. */
  const say = (i: number, key: keyof PriceExtra, value: unknown) =>
    set(list.map((x, j) => (j === i ? withOptional(x, key, value) : x)));
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Extras"
        hint="in the unit price"
        className="[&>header]:pt-1!"
        help={
          <>
            <ul className="space-y-0.5 tabular-nums">
              {ticks.map((t) => (
                <li key={t.key}>
                  {t.label}: {t.rate}
                </li>
              ))}
            </ul>
            <p>
              The rest are typed: work another company does and parts we buy in, for each piece or
              for the whole order. With margin, each quantity's margin is added, or the line's own;
              at cost, the customer pays what we pay. A US$ cost is converted at the quote's buying
              rate, and shipping is spread over the order. The customer sees one unit price, and
              reads what is in it for the lines ticked On the customer's copy. What is billed once,
              such as a die, goes under Tooling. Outside work becomes a step of the job, and its
              purchase order starts with the supplier, price and shipping typed here.
            </p>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          {ticks.map((t) => {
            const aside = t.needs && !t.on ? t.needs : t.unpriced ? "noted, not priced" : null;
            return (
              <CheckChip
                key={t.key}
                checked={t.on}
                // One already ticked can always be taken off.
                disabled={t.needs !== undefined && !t.on}
                title={t.rate}
                onChange={(on) => onChange(withExtraTick(quoteType, inputs, t.key, on))}
              >
                {t.label}
                {aside && <span className="text-xs font-normal">{aside}</span>}
              </CheckChip>
            );
          })}
          {list.length < MAX_PRICE_EXTRAS && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="xs">
                  <PlusIcon />
                  Add an extra
                  <ChevronDownIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {PRICE_EXTRA_CHOICES.map(({ text, ...extra }) => (
                  <DropdownMenuItem
                    key={text}
                    onSelect={() => set([...list, { ...extra, cost: 0, markup: true }])}
                  >
                    {text}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <datalist id={suppliersId}>
          {(suppliers ?? [])
            .filter((s) => !s.inactive && s.isOutworker)
            .map((s) => (
              <option key={s.code} value={s.name} />
            ))}
        </datalist>
        {list.length > 0 && (
          <ul aria-label="Outside work and bought-in parts" className="space-y-2">
            {list.map((x, i) => {
              const what = x.label.trim() || `${priceExtraLabel(x)} ${i + 1}`;
              return (
                // A row is its place in the list: its name is typed here.
                <li key={i} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <Segmented
                    label={`${what} kind`}
                    value={x.kind}
                    options={KINDS}
                    onChange={(kind) => change(i, { kind })}
                  />
                  <Input
                    aria-label={`Extra ${i + 1}`}
                    autoComplete="off"
                    maxLength={PRICE_EXTRA_LABEL_MAX}
                    placeholder={x.kind === "outside" ? "e.g. Wax coating" : "e.g. Plastic handle"}
                    className="h-9 min-w-40 flex-1"
                    value={x.label}
                    onChange={(e) => change(i, { label: e.target.value })}
                  />
                  {/* A supplier's prices by quantity have a box each; the first is also the cost. */}
                  {(x.costs ?? [null]).map((at, n) => (
                    <span key={at?.quantity ?? "one"} className="flex items-center gap-1">
                      <NumberInput
                        aria-label={at ? `${what} cost at ${intText(at.quantity)}` : `${what} cost`}
                        prefix="$"
                        min={0}
                        className={x.currency === "USD" ? undefined : "w-28"}
                        twin={cadTwin({
                          currencyCode: x.currency ?? "CAD",
                          exchangeRate: ctx.settings.fxUSDCAD,
                        })}
                        value={at ? at.cost : x.cost}
                        onChange={(typed) => {
                          const cost = typed ?? 0;
                          const costs = x.costs?.map((c, k) => (k === n ? { ...c, cost } : c));
                          change(i, { ...(n === 0 ? { cost } : {}), ...(costs ? { costs } : {}) });
                        }}
                      />
                      {at && (
                        <span className="text-muted-foreground text-xs" aria-hidden>
                          at {intText(at.quantity)}
                        </span>
                      )}
                    </span>
                  ))}
                  {x.costs && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      title="Use the first cost at every quantity"
                      onClick={() => say(i, "costs", undefined)}
                    >
                      One cost
                    </Button>
                  )}
                  <Segmented
                    label={`${what} is for`}
                    value={x.per}
                    options={PER}
                    onChange={(per) => change(i, { per })}
                  />
                  <Segmented
                    label={`${what} is priced`}
                    value={x.markup ? "markup" : "cost"}
                    options={PRICED}
                    onChange={(v) => change(i, { markup: v === "markup" })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="text-muted-foreground"
                    aria-label={`Remove ${what}`}
                    onClick={() => set(list.filter((_, j) => j !== i))}
                  >
                    <XIcon />
                  </Button>
                  <div className="flex basis-full flex-wrap items-center gap-x-2.5 gap-y-1 pl-3 text-xs">
                    {x.kind === "outside" && processes && (
                      <select
                        aria-label={`${what} step`}
                        title="The step the job gets for it"
                        className="border-input bg-background focus-visible:ring-ring/50 h-9 rounded-md border px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]"
                        value={outsideProcessOf(x)}
                        onChange={(e) => change(i, { process: e.target.value })}
                      >
                        {processes.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.description || p.code}
                          </option>
                        ))}
                        <option value="">No step, only a job note</option>
                      </select>
                    )}
                    <Input
                      aria-label={`${what} supplier`}
                      list={x.kind === "outside" ? suppliersId : undefined}
                      autoComplete="off"
                      maxLength={PRICE_EXTRA_SUPPLIER_MAX}
                      placeholder="Supplier"
                      className="h-9 w-44"
                      value={x.supplier ?? ""}
                      onChange={(e) => say(i, "supplier", e.target.value || undefined)}
                    />
                    <Segmented
                      label={`${what} currency`}
                      value={x.currency ?? "CAD"}
                      options={CURRENCIES}
                      onChange={(v) => say(i, "currency", v === "USD" ? "USD" : undefined)}
                    />
                    <span className="text-muted-foreground" aria-hidden>
                      Shipping, an order
                    </span>
                    <NumberInput
                      aria-label={`${what} shipping`}
                      prefix="$"
                      allowBlank
                      min={0}
                      className={x.currency === "USD" ? undefined : "w-24"}
                      twin={cadTwin({
                        currencyCode: x.currency ?? "CAD",
                        exchangeRate: ctx.settings.fxUSDCAD,
                      })}
                      decimals={2}
                      placeholder="none"
                      value={x.shipping ?? null}
                      onChange={(v) => say(i, "shipping", v && v > 0 ? v : undefined)}
                    />
                    {x.markup && (
                      <>
                        <span className="text-muted-foreground" aria-hidden>
                          Its own margin
                        </span>
                        <NumberInput
                          aria-label={`${what} margin`}
                          suffix="%"
                          allowBlank
                          min={0}
                          className="w-24"
                          placeholder="the quote's"
                          value={x.gpPct ?? null}
                          onChange={(v) =>
                            say(i, "gpPct", v === null ? undefined : Math.min(95, v))
                          }
                        />
                      </>
                    )}
                    <CheckChip
                      checked={x.printed === true}
                      title="Name it on the customer's copy. Its cost never prints."
                      onChange={(on) => say(i, "printed", on ? true : undefined)}
                    >
                      On the customer's copy
                    </CheckChip>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </QuoteSection>
    </QuoteForm>
  );
}
