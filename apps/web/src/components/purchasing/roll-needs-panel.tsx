import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  convertPrice,
  HOME_PRICE_CURRENCY,
  IsoDate,
  LB_PER_TON,
  type RollNeeds,
  roundPrice,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, CylinderIcon, Loader2Icon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Code, EmptyMessage, Panel } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import {
  formatLinFt,
  formatMsf,
  formatRollWidth,
  formatTons,
  rollPriceText,
} from "@/components/stock/roll-figures";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatInteger, moneyUnit, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { purchasingKey, raiseRollPurchaseOrderAtom, rollNeedsAtom } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { suppliersAtom } from "@/rpc/suppliers";
import { useBuyingRates } from "./new-po-dialog";

type Source = { readonly quoteNo: number } | { readonly specNo: string };

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

const errorOf = (cause: Cause.Cause<unknown>) =>
  Option.getOrUndefined(Cause.findErrorOption(cause)) as
    | { readonly _tag: string; readonly message?: string }
    | undefined;

/**
 * The chipboard rolls a won partition needs (rl-erp round 22, "Create roll PO"): each roll's
 * width (the one the partition engine found wastes least), the MSF and linear feet the job
 * takes, and that converted to pounds and tons at the roll's basis weight. One button raises
 * the board PO for them, priced per ton, for general stock. Shows nothing when the quote or
 * spec needs no rolls.
 */
export function RollNeedsPanel({ source }: { readonly source: Source }) {
  const [breakSeq, setBreakSeq] = useState<number | undefined>(undefined);
  const result = useAtomValue(rollNeedsAtom(source, breakSeq));
  return AsyncResult.builder(result)
    .onInitial(() => (
      <Panel title="Chipboard rolls to order">
        <Skeleton className="h-28" />
      </Panel>
    ))
    .onFailure((cause) => {
      const error = errorOf(cause);
      if (error?._tag === "InvalidState" || error?._tag === "NotFound") return null;
      return (
        <Panel title="Chipboard rolls to order">
          <EmptyMessage icon={CircleAlertIcon} title="Couldn't work out the rolls to order" />
        </Panel>
      );
    })
    .onSuccess((needs) => (
      <RollNeedsView source={source} needs={needs} onBreak={(seq) => setBreakSeq(seq)} />
    ))
    .render();
}

function RollNeedsView({
  source,
  needs,
  onBreak,
}: {
  readonly source: Source;
  readonly needs: RollNeeds;
  readonly onBreak: (seq: number) => void;
}) {
  const totalLbs = needs.rolls.reduce((s, r) => s + r.lbs, 0);
  const canRaise = useAccess().canCall("raiseRollPurchaseOrder");
  return (
    <Panel
      title="Chipboard rolls to order"
      description="Bought by the ton for general stock; each width is the one that trims least"
      action={
        needs.breaks.length > 1 ? (
          <Select value={String(needs.breakSeq)} onValueChange={(v) => onBreak(Number(v))}>
            <SelectTrigger size="sm" aria-label="Quantity the rolls are for" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {needs.breaks.map((b) => (
                <SelectItem key={b.seq} value={String(b.seq)}>
                  {formatInteger(b.quantity)} off
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : undefined
      }
      contentClassName="space-y-5"
    >
      <div className="-mx-1 overflow-x-auto px-1">
        <table className={cn("w-full min-w-[560px] text-sm", condensedTable)}>
          <thead className="text-muted-foreground text-xs">
            <tr className="[&>th]:border-b [&>th]:pb-2 [&>th]:font-medium">
              <th className="text-left">Roll</th>
              <th className="text-right">The job takes</th>
              <th className="text-right">To order</th>
              <th className="text-right">Free stock</th>
              <th className="text-right">On order</th>
            </tr>
          </thead>
          <tbody>
            {needs.rolls.map((r) => (
              <tr
                key={`${r.grade}|${r.rollWidthIn}`}
                className="[&>td]:border-b [&>td]:py-2.5 [&>td]:align-top"
                aria-label={`${r.grade} ${formatRollWidth(r.rollWidthIn)} roll`}
              >
                <td>
                  <div className="font-medium">
                    {r.grade} · {formatRollWidth(r.rollWidthIn)} wide
                  </div>
                  <div className="text-muted-foreground text-xs">
                    {r.pieces.join(", ")} · {r.lbPerMsf} lb/MSF ·{" "}
                    {r.partNo ? <Code>{r.partNo}</Code> : "new roll part"}
                  </div>
                </td>
                <td className="text-right tabular">
                  <div>{formatMsf(r.msf)}</div>
                  <div className="text-muted-foreground text-xs">
                    {formatLinFt(r.linFt)} · {formatInteger(r.sheets)} sheets
                  </div>
                </td>
                <td className="text-right tabular">
                  <div className="font-medium">{formatTons(r.tons)}</div>
                  <div className="text-muted-foreground text-xs">{formatInteger(r.lbs)} lb</div>
                </td>
                <td className="text-muted-foreground text-right tabular">
                  {r.freeLbs > 0 ? formatTons(r.freeLbs / LB_PER_TON) : "—"}
                </td>
                <td className="text-muted-foreground text-right tabular">
                  {r.onOrderLbs > 0 ? formatTons(r.onOrderLbs / LB_PER_TON) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canRaise && <RaiseRollPo source={source} needs={needs} totalLbs={totalLbs} />}
    </Panel>
  );
}

function RaiseRollPo({
  source,
  needs,
  totalLbs,
}: {
  readonly source: Source;
  readonly needs: RollNeeds;
  readonly totalLbs: number;
}) {
  const navigate = useNavigate();
  const ids = { supplier: useId(), price: useId(), due: useId() };
  const raise = useAtomSet(raiseRollPurchaseOrderAtom, { mode: "promiseExit" });
  const suppliersResult = useAtomValue(suppliersAtom);
  const suppliers = useMemo(
    () =>
      AsyncResult.getOrElse(suppliersResult, () => [])
        .filter((s) => !s.inactive)
        .toSorted((a, b) => a.name.localeCompare(b.name)),
    [suppliersResult],
  );
  const quotedPerTon = needs.rolls[0]?.quotedPerTon ?? 0;
  const [supplierCode, setSupplierCode] = useState("");
  /** The price as typed: null when the box was cleared, undefined until it is touched. */
  const [typedPerTon, setTypedPerTon] = useState<number | null | undefined>(undefined);
  const buyingRates = useBuyingRates();
  const currency = buyingRates(suppliers.find((s) => s.code === supplierCode)?.currencyCode);
  // The quote's price is in Canadian dollars, the PO in the supplier's currency.
  const quoted = convertPrice(quotedPerTon, HOME_PRICE_CURRENCY, currency);
  const perTon =
    typedPerTon === undefined ? (quoted === null ? null : roundPrice(quoted)) : typedPerTon;
  const [dueOn, setDueOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lbPerMsf = needs.rolls[0]?.lbPerMsf ?? null;

  const submit = async () => {
    setError(null);
    if (!supplierCode) return setError("Choose the supplier.");
    if (typedPerTon === null || (typedPerTon !== undefined && !(typedPerTon >= 0)))
      return setError("Enter the price per ton.");
    setBusy(true);
    const exit = await raise({
      payload: {
        ...source,
        breakSeq: needs.breakSeq,
        supplierCode,
        // An untouched price is left to the server, which converts it at the PO's own rate.
        ...(typedPerTon == null ? {} : { pricePerTon: typedPerTon }),
        ...(dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
      },
      reactivityKeys: [purchasingKey, stockKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Roll PO ${exit.value.poNo} raised`, {
        description: `${formatTons(totalLbs / LB_PER_TON)} of chipboard from ${exit.value.supplierName}`,
      });
      void navigate({ to: "/purchasing/$poNo", params: { poNo: String(exit.value.poNo) } });
    } else {
      setError(errorOf(exit.cause)?.message ?? "Couldn't raise the roll PO. Try again.");
    }
  };

  return (
    <div className="bg-muted/40 grid gap-4 rounded-lg p-4 sm:grid-cols-[minmax(0,1fr)_9rem_10rem_auto] sm:items-end">
      <Field>
        <FieldLabel htmlFor={ids.supplier}>Roll supplier</FieldLabel>
        <Select value={supplierCode} onValueChange={setSupplierCode}>
          <SelectTrigger id={ids.supplier} className="w-full bg-background">
            <SelectValue placeholder="Choose a supplier" />
          </SelectTrigger>
          <SelectContent>
            {suppliers.map((s) => (
              <SelectItem key={s.code} value={s.code}>
                {s.name} ({s.code})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel htmlFor={ids.price}>
          Price per ton ({moneyUnit(currency.currencyCode)})
        </FieldLabel>
        <Input
          id={ids.price}
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          className="bg-background tabular"
          value={perTon ?? ""}
          onChange={(e) => setTypedPerTon(e.target.value === "" ? null : e.target.valueAsNumber)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={ids.due}>Due</FieldLabel>
        <Input
          id={ids.due}
          type="date"
          min={todayIso()}
          className="bg-background"
          value={dueOn}
          onChange={(e) => setDueOn(e.target.value)}
        />
      </Field>
      <Button onClick={submit} disabled={busy || needs.rolls.length === 0}>
        {busy ? <Loader2Icon className="animate-spin" /> : <CylinderIcon />}
        Raise roll PO
      </Button>
      <FieldDescription className="sm:col-span-4">
        {formatTons(totalLbs / LB_PER_TON)} ({formatInteger(totalLbs)} lb) for{" "}
        {formatInteger(needs.quantity)} off
        {perTon !== null &&
          perTon >= 0 &&
          ` at ${rollPriceText(perTon, lbPerMsf, currency.currencyCode)}`}
        . Roll parts not yet in stock are added.
      </FieldDescription>
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm sm:col-span-4"
        >
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
