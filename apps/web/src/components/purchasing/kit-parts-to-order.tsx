import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  HOME_CURRENCY,
  IsoDate,
  type KitPartProposal,
  kitPartPriceEach,
  type PriceCurrency,
  type PurchaseOrder,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, Loader2Icon, PackageCheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, Panel } from "@/components/app/page";
import { CustomerLink, JobLink, OrderRef, PurchaseOrderLink } from "@/components/links";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { date, formatMoney, formatMoneyIn, moneyUnit, qty } from "@/lib/format";
import { kitsKey } from "@/rpc/kits";
import {
  kitPartProposalsAtom,
  purchasingKey,
  raiseKitPartPurchaseOrdersAtom,
} from "@/rpc/purchasing";
import { suppliersAtom } from "@/rpc/suppliers";
import { useBuyingRates } from "./new-po-dialog";

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** What the buyer has made of one proposal. */
interface Draft {
  readonly ticked: boolean;
  readonly supplierCode: string;
  readonly quantity: string;
  /** The price the buyer typed; without one it follows the quantity and the supplier. */
  readonly price: string | undefined;
  readonly dueOn: string;
}

/**
 * The price each on the PO, in its supplier's currency: the unit cost with the part's set-up
 * spread over the quantity.
 */
const priceFor = (p: KitPartProposal, d: Draft, to: PriceCurrency) =>
  String(kitPartPriceEach(p, to, Number(d.quantity)) ?? "");

/** The part's buying terms, when it has any: "Min. order 1,500 · 5% overs · $50.00 set-up". */
const termsOf = (p: KitPartProposal) =>
  [
    ...(p.moq > 0 ? [`Min. order ${qty(p.moq)}`] : []),
    ...(p.oversPct > 0 ? [`${p.oversPct}% overs`] : []),
    ...(p.setupCost > 0 ? [`${formatMoney(p.setupCost)} set-up in the price`] : []),
  ].join(" · ");

const keyOf = (p: KitPartProposal) => `${p.kitWoNo}/${p.partId}`;

const draftOf = (p: KitPartProposal): Draft => ({
  ticked: false,
  supplierCode: p.supplierCode ?? "",
  quantity: String(p.quantity),
  price: undefined,
  dueOn: p.requiredBy,
});

/**
 * Bought-in components open kit jobs are short of (docs/departures.md, "Kits"). The
 * buyer checks each line and raises the POs; what arrives is held for the kit. Hidden while
 * there is nothing to order.
 */
export function KitPartsToOrder() {
  const result = useAtomValue(kitPartProposalsAtom);
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).filter(
    (s) => !s.inactive,
  );
  const raise = useAtomSet(raiseKitPartPurchaseOrdersAtom, { mode: "promiseExit" });
  const buyingRates = useBuyingRates();
  /** The currency of the supplier a line goes to; the proposal's own rate for its own supplier. */
  const currencyOf = (p: KitPartProposal, supplierCode: string): PriceCurrency => {
    const code = suppliers.find((s) => s.code === supplierCode)?.currencyCode ?? p.currencyCode;
    return code === p.currencyCode ? p : buyingRates(code);
  };
  const canRaise = useAccess().canCall("raiseKitPartPurchaseOrders");
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [raised, setRaised] = useState<ReadonlyArray<PurchaseOrder>>([]);

  if (AsyncResult.isFailure(result)) {
    return (
      <Panel title="Bought-in parts for kits">
        <p role="alert" className="text-critical-ink text-sm">
          Couldn't load the parts to order for kits. Reload the page.
        </p>
      </Panel>
    );
  }
  const proposals = AsyncResult.getOrElse(result, () => []);
  if (proposals.length === 0 && raised.length === 0) return null;

  const draft = (p: KitPartProposal) => drafts.get(keyOf(p)) ?? draftOf(p);
  const setDraft = (p: KitPartProposal, patch: Partial<Draft>) =>
    setDrafts((m) => new Map(m).set(keyOf(p), { ...(m.get(keyOf(p)) ?? draftOf(p)), ...patch }));
  const ticked = proposals.filter((p) => draft(p).ticked);

  const submit = async () => {
    setError(null);
    const lines = [];
    for (const p of ticked) {
      const d = draft(p);
      const what = `${p.partNo} on job ${p.kitWoNo}`;
      const quantity = Number(d.quantity);
      const price = Number(d.price);
      // An untouched price is left to the server, which converts it at the PO's own rate.
      const priced = d.price === undefined && p.unitCost !== null;
      if (d.supplierCode === "") return setError(`Choose a supplier for ${what}.`);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return setError(`Enter how many to order of ${what}.`);
      }
      if (!priced && (!d.price?.trim() || !Number.isFinite(price) || price < 0)) {
        return setError(`Enter a price for ${what}.`);
      }
      lines.push({
        kitWoNo: p.kitWoNo,
        partId: p.partId,
        supplierCode: d.supplierCode,
        quantity,
        ...(priced ? {} : { price }),
        ...(d.dueOn ? { dueOn: toIsoDate(d.dueOn) } : {}),
      });
    }
    setBusy(true);
    const exit = await raise({ payload: { lines }, reactivityKeys: [purchasingKey, kitsKey] });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      const nos = exit.value.map((po) => po.poNo).join(", ");
      toast.success(`${exit.value.length === 1 ? "PO" : "POs"} ${nos} raised`);
      setRaised(exit.value);
      setDrafts(new Map());
    } else {
      setError(describeFailure(exit));
    }
  };

  return (
    <Panel
      title="Bought-in parts for kits"
      description="Kit components that are bought rather than made, less what is in stock or on order for the kit. What arrives is held for the kit."
      contentClassName="grid gap-4"
    >
      {raised.length > 0 && (
        <div
          role="status"
          className="bg-success-soft text-success-ink flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-4 py-3 text-sm"
        >
          <PackageCheckIcon className="size-4 shrink-0" />
          <span>Raised:</span>
          {raised.map((po) => (
            <span key={po.poNo}>
              <PurchaseOrderLink poNo={po.poNo}>PO {po.poNo}</PurchaseOrderLink> ({po.supplierName},{" "}
              {po.totalValue === null
                ? "value not shown"
                : formatMoneyIn(po.totalValue, po.currencyCode)}
              )
            </span>
          ))}
        </div>
      )}
      {proposals.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <Table aria-label="Bought-in parts for kits">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">
                    <span className="sr-only">Order</span>
                  </TableHead>
                  <TableHead>Part</TableHead>
                  <TableHead>For kit</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Quantity</TableHead>
                  <TableHead>$ each</TableHead>
                  <TableHead>Due</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {proposals.map((p) => {
                  const d = draft(p);
                  const what = `${p.partNo} on job ${p.kitWoNo}`;
                  const currency = currencyOf(p, d.supplierCode);
                  return (
                    <TableRow key={keyOf(p)} data-state={d.ticked ? "selected" : undefined}>
                      <TableCell>
                        <Checkbox
                          checked={d.ticked}
                          aria-label={`Order ${what}`}
                          onCheckedChange={(v) => setDraft(p, { ticked: v === true })}
                        />
                      </TableCell>
                      <TableCell>
                        <Code>{p.partNo}</Code>
                        <div className="text-muted-foreground text-xs">{p.description}</div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <JobLink woNo={p.kitWoNo}>{p.kitWoNo}</JobLink>
                          {p.salesOrderNo !== null && (
                            <OrderRef
                              customerPo={p.customerPo}
                              orderNo={p.salesOrderNo}
                              lineNo={p.lineNo}
                            />
                          )}
                          {p.customerCode !== null && (
                            <CustomerLink code={p.customerCode}>
                              {p.customerName ?? p.customerCode}
                            </CustomerLink>
                          )}
                        </div>
                        <div className="text-muted-foreground text-xs tabular">
                          Needs {qty(p.requiredQty)} for {qty(p.kitQuantity)} kits, wanted{" "}
                          {date(p.requiredBy)}
                        </div>
                        {termsOf(p) && (
                          <div className="text-muted-foreground text-xs tabular">{termsOf(p)}</div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Select
                          value={d.supplierCode}
                          onValueChange={(supplierCode) => setDraft(p, { supplierCode })}
                        >
                          <SelectTrigger aria-label={`Supplier for ${what}`} className="w-48">
                            <SelectValue placeholder="Choose a supplier" />
                          </SelectTrigger>
                          <SelectContent>
                            {suppliers.map((s) => (
                              <SelectItem key={s.code} value={s.code}>
                                {s.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          min={0}
                          step="any"
                          aria-label={`Quantity of ${what}`}
                          className="w-28 tabular"
                          value={d.quantity}
                          onChange={(e) => setDraft(p, { quantity: e.target.value })}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          min={0}
                          step="any"
                          aria-label={`Price of ${what}`}
                          placeholder="No price"
                          className="w-28 tabular"
                          value={d.price ?? priceFor(p, d, currency)}
                          onChange={(e) => setDraft(p, { price: e.target.value })}
                        />
                        {currency.currencyCode !== HOME_CURRENCY && (
                          <div className="text-muted-foreground mt-1 text-xs">
                            {moneyUnit(currency.currencyCode)}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Input
                          type="date"
                          aria-label={`Due date of ${what}`}
                          className="w-40"
                          value={d.dueOn}
                          onChange={(e) => setDraft(p, { dueOn: e.target.value })}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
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
          {canRaise && (
            <div className="flex justify-end">
              <Button onClick={submit} disabled={busy || ticked.length === 0}>
                {busy && <Loader2Icon className="animate-spin" />}
                Order kit parts
              </Button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
