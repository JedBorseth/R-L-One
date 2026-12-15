import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoughtInLineToOrder,
  type ConfirmedBoughtInLine,
  IsoDate,
  type PurchaseOrder,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, Loader2Icon, PackageCheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, Panel, StatusBadge } from "@/components/app/page";
import { CustomerLink, OrderRef, PurchaseOrderLink } from "@/components/links";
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
import { date, formatMoney, qty } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { salesOrdersKey } from "@/rpc/orders";
import { purchasingKey } from "@/rpc/purchasing";
import { boughtInLinesToOrderAtom, raiseBoughtInPurchaseOrdersAtom } from "@/rpc/queues";
import { suppliersAtom } from "@/rpc/suppliers";

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** What the buyer has made of one order line. */
interface Draft {
  readonly ticked: boolean;
  readonly supplierCode: string;
  readonly quantity: string;
  readonly price: string;
  /** The unit the price is per: the supplier's price on file's, else each. */
  readonly unitCode: string;
  readonly dueOn: string;
}

/** The order line's draft with the supplier's price on file, when it has one. */
const withSupplier = (line: BoughtInLineToOrder, supplierCode: string) => {
  const onFile = line.suppliers.find((s) => s.supplierCode === supplierCode);
  return {
    supplierCode,
    price: onFile?.price == null ? "" : String(onFile.price),
    unitCode: onFile?.unitCode ?? "EAC",
  };
};

const draftOf = (line: BoughtInLineToOrder): Draft => ({
  ticked: false,
  quantity: String(line.toOrderQty),
  dueOn: line.dueOn,
  // The cheapest supplier with a price on file comes first.
  ...withSupplier(line, line.suppliers[0]?.supplierCode ?? ""),
});

/**
 * Order lines for bought-in products with something left to order (docs/quote-to-invoice-gaps.md
 * 3.8). Each starts with the cheapest supplier that has a price on file for the item and that
 * price; the buyer ticks the lines and raises back-to-back POs, one per supplier and order.
 * Hidden while there is nothing to order.
 */
export function BoughtInLinesToOrder() {
  if (!useAccess().canCall("listBoughtInLinesToOrder")) return null;
  return <BoughtInLinesList />;
}

function BoughtInLinesList() {
  const result = useAtomValue(boughtInLinesToOrderAtom);
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).filter(
    (s) => !s.inactive,
  );
  const raise = useAtomSet(raiseBoughtInPurchaseOrdersAtom, { mode: "promiseExit" });
  const canRaise = useAccess().canCall("raiseBoughtInPurchaseOrders");
  const [drafts, setDrafts] = useState<ReadonlyMap<number, Draft>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [raised, setRaised] = useState<ReadonlyArray<PurchaseOrder>>([]);

  if (AsyncResult.isFailure(result)) {
    return (
      <Panel title="Bought-in order lines">
        <p role="alert" className="text-critical-ink text-sm">
          Couldn't load the bought-in order lines to order. Reload the page.
        </p>
      </Panel>
    );
  }
  const lines = AsyncResult.getOrElse(result, () => []);
  if (lines.length === 0 && raised.length === 0) return null;

  const draft = (l: BoughtInLineToOrder) => drafts.get(l.salesOrderLineId) ?? draftOf(l);
  const setDraft = (l: BoughtInLineToOrder, patch: Partial<Draft>) =>
    setDrafts((m) =>
      new Map(m).set(l.salesOrderLineId, {
        ...(m.get(l.salesOrderLineId) ?? draftOf(l)),
        ...patch,
      }),
    );
  const ticked = lines.filter((l) => draft(l).ticked);

  const submit = async () => {
    setError(null);
    const confirmed: Array<ConfirmedBoughtInLine> = [];
    for (const l of ticked) {
      const d = draft(l);
      const what = `${l.partNo} on ${orderText(l)}`;
      const quantity = Number(d.quantity);
      const price = Number(d.price);
      if (d.supplierCode === "") return setError(`Choose a supplier for ${what}.`);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return setError(`Enter how many to order of ${what}.`);
      }
      if (d.price.trim() === "" || !Number.isFinite(price) || price < 0) {
        return setError(`Enter a price for ${what}.`);
      }
      confirmed.push({
        salesOrderLineId: l.salesOrderLineId,
        supplierCode: d.supplierCode as ConfirmedBoughtInLine["supplierCode"],
        quantity,
        price,
        unitCode: d.unitCode,
        ...(d.dueOn ? { dueOn: toIsoDate(d.dueOn) } : {}),
      });
    }
    setBusy(true);
    const exit = await raise({
      payload: { lines: confirmed },
      reactivityKeys: [purchasingKey, salesOrdersKey],
    });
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
    <section id="bought-in" className="scroll-mt-20">
      <Panel
        title="Bought-in order lines"
        description="Order lines for products bought from a supplier, less what is already on order or shipped. Each starts with the cheapest supplier price on file for the item. What arrives goes to stock for the order."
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
                <PurchaseOrderLink poNo={po.poNo}>PO {po.poNo}</PurchaseOrderLink> (
                {po.supplierName},{" "}
                {po.totalValue === null ? "value not shown" : formatMoney(po.totalValue)})
              </span>
            ))}
          </div>
        )}
        {lines.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <Table aria-label="Bought-in order lines">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8">
                      <span className="sr-only">Order</span>
                    </TableHead>
                    <TableHead>Part</TableHead>
                    <TableHead>For order</TableHead>
                    <TableHead>Supplier</TableHead>
                    <TableHead>Quantity</TableHead>
                    <TableHead>Price</TableHead>
                    <TableHead>Due</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((l) => {
                    const d = draft(l);
                    const what = `${l.partNo} on ${orderText(l)}`;
                    const priced = new Set(l.suppliers.map((s) => s.supplierCode));
                    const others = suppliers.filter((s) => !priced.has(s.code));
                    return (
                      <TableRow
                        key={l.salesOrderLineId}
                        data-state={d.ticked ? "selected" : undefined}
                      >
                        <TableCell>
                          <Checkbox
                            checked={d.ticked}
                            aria-label={`Order ${what}`}
                            onCheckedChange={(v) => setDraft(l, { ticked: v === true })}
                          />
                        </TableCell>
                        <TableCell>
                          <Code>{l.partNo}</Code>
                          <div className="text-muted-foreground max-w-[16rem] truncate text-xs">
                            {l.description}
                          </div>
                          {l.boughtInType === "supplier_despatch" && (
                            <StatusBadge tone="neutral" className="mt-1">
                              Supplier ships
                            </StatusBadge>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-baseline gap-x-2">
                            <OrderRef
                              customerPo={l.customerPo}
                              orderNo={l.orderNo}
                              lineNo={l.lineNo}
                            />
                            <CustomerLink code={l.customerCode}>{l.customerName}</CustomerLink>
                          </div>
                          <div className="text-muted-foreground text-xs tabular">
                            {qty(l.toOrderQty)} to order of {qty(l.quantity)}
                            {l.orderedQty > 0 ? `, ${qty(l.orderedQty)} on order` : ""}
                            {l.freeStock > 0 ? `, ${qty(l.freeStock)} free in stock` : ""}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Select
                            value={d.supplierCode}
                            onValueChange={(code) => setDraft(l, withSupplier(l, code))}
                          >
                            <SelectTrigger aria-label={`Supplier for ${what}`} className="w-52">
                              <SelectValue placeholder="Choose a supplier" />
                            </SelectTrigger>
                            <SelectContent>
                              {l.suppliers.map((s) => (
                                <SelectItem key={s.supplierCode} value={s.supplierCode}>
                                  {s.supplierName}
                                  {s.price === null
                                    ? ""
                                    : ` · ${formatMoney(s.price)} / ${s.unitCode}`}
                                </SelectItem>
                              ))}
                              {others.map((s) => (
                                <SelectItem key={s.code} value={s.code}>
                                  {s.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {l.suppliers.length === 0 && (
                            <div className="text-muted-foreground mt-1 text-xs">
                              No supplier price on file for this item
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <Input
                            type="number"
                            min={0}
                            step="any"
                            aria-label={`Quantity of ${what}`}
                            className="w-28 tabular"
                            value={d.quantity}
                            onChange={(e) => setDraft(l, { quantity: e.target.value })}
                          />
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <Input
                              type="number"
                              min={0}
                              step="any"
                              aria-label={`Price of ${what}`}
                              placeholder="No price"
                              className="w-28 tabular"
                              value={d.price}
                              onChange={(e) => setDraft(l, { price: e.target.value })}
                            />
                            <span className="text-muted-foreground text-xs">/ {d.unitCode}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Input
                            type="date"
                            aria-label={`Due date of ${what}`}
                            className="w-40"
                            value={d.dueOn}
                            onChange={(e) => setDraft(l, { dueOn: e.target.value })}
                          />
                          <div className="text-muted-foreground mt-1 text-xs">
                            Order due {date(l.dueOn)}
                          </div>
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
                  Order bought-in lines
                </Button>
              </div>
            )}
          </>
        )}
      </Panel>
    </section>
  );
}
