import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  convertPrice,
  HOME_PRICE_CURRENCY,
  IsoDate,
  LB_PER_TON,
  linFtToLbs,
  msfToLbs,
  type PriceCurrency,
  roundPrice,
  type StockPart,
  type Supplier,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, Loader2Icon, PlusIcon, Trash2Icon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { PriceInput } from "@/components/price-input";
import {
  formatRollWidth,
  isRoll,
  type RollSpec,
  rollPriceText,
  rollQuantityText,
} from "@/components/stock/roll-figures";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCadRates } from "@/lib/cad-rates";
import { formatMoneyIn, moneyUnit, todayIso } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { createPurchaseOrderAtom, purchasingKey } from "@/rpc/purchasing";
import { partsOfKindAtom, stockKey } from "@/rpc/stock";
import { suppliersAtom } from "@/rpc/suppliers";

/** What a roll line's quantity is typed in; it is ordered in pounds, priced per ton. */
type OrderUnit = "t" | "msf" | "linft";
const unitLabels: Record<OrderUnit, string> = { t: "tons", msf: "MSF", linft: "lin ft" };

interface DraftLine {
  readonly key: number;
  readonly partId: string;
  readonly amount: number | undefined;
  readonly unit: OrderUnit;
  /** The price as typed: null when the box was cleared, undefined until it is touched. */
  readonly perTon: number | null | undefined;
}

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/**
 * A line's price per ton in the supplier's currency: as typed, else the roll part's cost per lb,
 * which is in Canadian dollars. None when it has no cost or it's hidden.
 */
const perTonOf = (
  line: DraftLine,
  costPerLb: number | null | undefined,
  currency: PriceCurrency,
): number | undefined => {
  if (line.perTon !== undefined) return line.perTon ?? undefined;
  if (!costPerLb) return undefined;
  const price = convertPrice(costPerLb * LB_PER_TON, HOME_PRICE_CURRENCY, currency);
  return price === null ? undefined : roundPrice(price);
};

/** The pounds a line orders, from what was typed in its unit. */
const poundsOf = (line: DraftLine, roll: RollSpec | undefined) => {
  const amount = line.amount ?? 0;
  if (!roll || !(amount > 0)) return 0;
  switch (line.unit) {
    case "t":
      return amount * LB_PER_TON;
    case "msf":
      return msfToLbs(amount, roll.lbPerMsf);
    case "linft":
      return linFtToLbs(amount, roll.rollWidthIn, roll.lbPerMsf);
  }
};

/**
 * Raises a board PO for chipboard rolls bought for stock: a roll part per line, the quantity
 * in tons (or MSF or linear feet, converted at the roll's width and basis weight) and the
 * price per ton. Rolls a won partition needs are ordered from its quote or spec instead.
 */
export function NewRollPoDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        {open && <NewRollPoBody onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function NewRollPoBody({ onDone }: { readonly onDone: () => void }) {
  const navigate = useNavigate();
  const ids = { supplier: useId(), due: useId() };
  const create = useAtomSet(createPurchaseOrderAtom, { mode: "promiseExit" });
  const suppliers = activeSuppliers(useAtomValue(suppliersAtom));
  const rollsResult = useAtomValue(partsOfKindAtom("roll"));
  const rolls = useMemo(
    () =>
      AsyncResult.getOrElse(rollsResult, () => [] as ReadonlyArray<StockPart>).filter(
        (p): p is StockPart & RollSpec => isRoll(p),
      ),
    [rollsResult],
  );
  const byId = useMemo(() => new Map(rolls.map((r) => [String(r.id), r])), [rolls]);
  const [supplierCode, setSupplierCode] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [lines, setLines] = useState<ReadonlyArray<DraftLine>>([
    { key: 0, partId: "", amount: undefined, unit: "t", perTon: undefined },
  ]);
  const [opened] = useState(lines);
  useDirtyDialog(supplierCode !== "" || dueOn !== "" || lines !== opened);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setLine = (key: number, patch: Partial<DraftLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const { buying } = useCadRates();
  const currency = buying(suppliers.find((s) => s.code === supplierCode));
  const priceOf = (l: DraftLine) => perTonOf(l, byId.get(l.partId)?.sheetCost, currency);
  const total = lines.reduce((s, l) => {
    const lbs = poundsOf(l, byId.get(l.partId));
    return s + (lbs / LB_PER_TON) * (priceOf(l) ?? 0);
  }, 0);

  const submit = async () => {
    setError(null);
    if (!supplierCode) return setError("Choose the supplier.");
    const payload = [];
    for (const [i, l] of lines.entries()) {
      const roll = byId.get(l.partId);
      if (!roll) return setError(`Choose the roll on line ${i + 1}.`);
      const lbs = Math.round(poundsOf(l, roll));
      if (!(lbs > 0)) return setError(`Enter how much to order on line ${i + 1}.`);
      payload.push({
        partId: roll.id,
        quantity: lbs,
        priceBasis: "per_ton" as const,
        price: priceOf(l) ?? 0,
        ...(dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
      });
    }
    setBusy(true);
    const exit = await create({
      payload: { type: "board", supplierCode, notes: "Chipboard rolls for stock.", lines: payload },
      reactivityKeys: [purchasingKey, stockKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Roll PO ${exit.value.poNo} raised`);
      onDone();
      void navigate({ to: "/purchasing/$poNo", params: { poNo: String(exit.value.poNo) } });
    } else {
      const e = Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as
        | { readonly message?: string }
        | undefined;
      setError(e?.message ?? "Couldn't raise the roll PO. Try again.");
    }
  };

  return (
    <div className="grid min-w-0 gap-6">
      <DialogHeader>
        <DialogTitle>New roll PO</DialogTitle>
        <DialogDescription>
          Chipboard rolls for stock, bought by weight and priced per ton. Type the quantity in tons,
          MSF or linear feet; it is ordered in pounds at the roll's basis weight.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
        <Field>
          <FieldLabel htmlFor={ids.supplier}>Supplier</FieldLabel>
          <Select value={supplierCode} onValueChange={setSupplierCode}>
            <SelectTrigger id={ids.supplier} className="w-full">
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
          <FieldLabel htmlFor={ids.due}>Due</FieldLabel>
          <Input
            id={ids.due}
            type="date"
            min={todayIso()}
            value={dueOn}
            onChange={(e) => setDueOn(e.target.value)}
          />
        </Field>
      </div>

      <div className="grid gap-3">
        {rolls.length === 0 && (
          <p className="text-muted-foreground text-sm">
            No roll parts yet. Add one on the Inventory screen (New part → Roll), or raise the PO
            from a won partition quote, which adds them.
          </p>
        )}
        {lines.map((line, i) => {
          const roll = byId.get(line.partId);
          const lbs = poundsOf(line, roll);
          const perTon = priceOf(line);
          return (
            <div key={line.key} className="grid gap-2 rounded-lg border p-3">
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_6.5rem_8rem_auto]">
                <Select
                  value={line.partId}
                  onValueChange={(partId) => setLine(line.key, { partId })}
                >
                  <SelectTrigger aria-label={`Roll on line ${i + 1}`} className="w-full">
                    <SelectValue placeholder="Choose a roll" />
                  </SelectTrigger>
                  <SelectContent>
                    {rolls.map((r) => (
                      <SelectItem key={r.id} value={String(r.id)}>
                        {r.partNo} · {r.grade ?? "roll"} {formatRollWidth(r.rollWidthIn)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  aria-label={`Quantity on line ${i + 1}`}
                  className="tabular"
                  value={line.amount ?? ""}
                  onChange={(e) =>
                    setLine(line.key, {
                      amount: e.target.value === "" ? undefined : e.target.valueAsNumber,
                    })
                  }
                />
                <Select
                  value={line.unit}
                  onValueChange={(unit) => setLine(line.key, { unit: unit as OrderUnit })}
                >
                  <SelectTrigger aria-label={`Unit on line ${i + 1}`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(unitLabels) as Array<OrderUnit>).map((u) => (
                      <SelectItem key={u} value={u}>
                        {unitLabels[u]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <PriceInput
                  twin={cadTwin(currency)}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  aria-label={`Price per ton on line ${i + 1}`}
                  placeholder={
                    cadTwin(currency) ? undefined : `${moneyUnit(currency.currencyCode)} / ton`
                  }
                  className="tabular"
                  value={perTon ?? ""}
                  onChange={(e) =>
                    setLine(line.key, {
                      perTon: e.target.value === "" ? null : e.target.valueAsNumber,
                    })
                  }
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove line ${i + 1}`}
                  disabled={lines.length === 1}
                  onClick={() => setLines((ls) => ls.filter((l) => l.key !== line.key))}
                >
                  <Trash2Icon />
                </Button>
              </div>
              <p className="text-muted-foreground text-xs tabular">
                {roll && lbs > 0
                  ? `${rollQuantityText(lbs, roll)}${
                      perTon !== undefined
                        ? ` · ${rollPriceText(perTon, roll.lbPerMsf, currency)} · ${formatMoneyIn(
                            (lbs / LB_PER_TON) * perTon,
                            currency,
                          )}`
                        : ""
                    }`
                  : "Choose a roll and how much to order."}
              </p>
            </div>
          );
        })}
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setLines((ls) => [
                ...ls,
                {
                  key: Math.max(...ls.map((l) => l.key)) + 1,
                  partId: "",
                  amount: undefined,
                  unit: "t",
                  perTon: undefined,
                },
              ])
            }
          >
            <PlusIcon />
            Add a roll
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <DialogFooter className="items-center sm:justify-between">
        <span className="text-muted-foreground text-sm tabular">
          Order value {formatMoneyIn(total, currency)}
        </span>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2Icon className="animate-spin" />}
            Raise roll PO
          </Button>
        </div>
      </DialogFooter>
    </div>
  );
}

const activeSuppliers = (
  result: AsyncResult.AsyncResult<ReadonlyArray<Supplier>, unknown>,
): ReadonlyArray<Supplier> =>
  AsyncResult.getOrElse(result, () => [] as ReadonlyArray<Supplier>)
    .filter((s) => !s.inactive)
    .toSorted((a, b) => a.name.localeCompare(b.name));
