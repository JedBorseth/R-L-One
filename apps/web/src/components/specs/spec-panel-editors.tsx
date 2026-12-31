import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { SpecChargeInput, SpecDetail, SpecQtyBreakInput } from "@rl-one/domain";
import { roundLinePrice } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CopyIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { ServerError } from "@/components/estimating/dialog-parts";
import { type RouteOp, RouteOpsEditor } from "@/components/estimating/route-ops-editor";
import { PriceInput } from "@/components/price-input";
import { useSharedEdit } from "@/components/shared-edit";
import { CadPricesNote, RaisedPricesNote } from "@/components/specs/break-price";
import { belowCostText, breaksBelowCost } from "@/components/specs/spec-readiness";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { useCustomerCurrency } from "@/lib/customer-currency";
import { describeExit } from "@/lib/errors";
import { foreignTwin } from "@/lib/price-twin";
import { styleAtom } from "@/rpc/estimating";
import {
  setSpecChargesMutation,
  setSpecQtyBreaksMutation,
  setSpecRouteMutation,
  specsKey,
} from "@/rpc/specs";

let nextKey = 1;

const numberOrUndefined = (text: string) => {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : Number.NaN;
};

/* ------------------------------------------------------------------------------------------ */
/* Price breaks                                                                               */
/* ------------------------------------------------------------------------------------------ */

const keyed = <T extends object>(rows: ReadonlyArray<T>): Array<T & { readonly key: number }> =>
  rows.map((row) => ({ ...row, key: nextKey++ }));
const unkeyed = <T extends { readonly key: number }>(
  rows: ReadonlyArray<T>,
): ReadonlyArray<Omit<T, "key">> => rows.map(({ key: _, ...row }) => row);

interface BreakRow {
  readonly key: number;
  readonly quantity: string;
  readonly cost: string;
  readonly price: string;
}

/**
 * The quantity breaks of a version, at any status: quantity, cost per 1,000 (with `costs.view`)
 * and the price (each, or per 1,000 for a THO-priced spec). The server works out the markup.
 * A break kept at the same quantity keeps its fixed-price pin and minimum order value.
 */
export function QtyBreaksDialog({
  spec,
  open,
  onOpenChange,
}: {
  readonly spec: SpecDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        {open && <QtyBreaksForm spec={spec} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function QtyBreaksForm({
  spec,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly onDone: () => void;
}) {
  const currency = useCustomerCurrency(spec.customerCode);
  const save = useAtomSet(setSpecQtyBreaksMutation, { mode: "promiseExit" });
  const showCosts = useAccess().can("costs.view");
  const perThousand = spec.priceUnitCode === "THO";
  const inCad = spec.currencyCode === "CAD" ? "" : " (CAD)";
  const breaksOf = (item: SpecDetail): ReadonlyArray<Omit<BreakRow, "key">> =>
    item.qtyBreaks.map((b) => ({
      quantity: String(b.quantity),
      cost: b.totalCostPer1000 === null ? "" : String(b.totalCostPer1000),
      price:
        b.priceEach === null ? "" : String(perThousand ? perThousandOf(b.priceEach) : b.priceEach),
    }));
  const [rows, setRows] = useState<Array<BreakRow>>(() => keyed(breaksOf(spec)));
  // The server refuses to save over breaks newer than the ones this form started from.
  const edit = useSharedEdit({
    record: spec,
    valuesOf: (item) => ({ rows: breaksOf(item) }),
    values: { rows: unkeyed(rows) },
    onValues: (theirs) => theirs.rows !== undefined && setRows(keyed(theirs.rows)),
    fields: {
      rows: {
        name: "Price breaks",
        show: (breaks) => breaks.map((b) => `${b.quantity} at ${b.price}`).join(", ") || "none",
      },
    },
  });
  const [pending, setPending] = useState(false);
  useDirtyDialog(edit.dirty);
  useSavingDialog(pending);
  const [error, setError] = useState<string | null>(null);
  const change = (key: number, patch: Partial<BreakRow>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  /** The breaks typed that sell for less than they cost, while asking whether to save them. */
  const [asking, setAsking] = useState<ReadonlyArray<SpecQtyBreakInput>>([]);

  const submit = async (belowCostAccepted = false) => {
    const breaks: Array<SpecQtyBreakInput> = [];
    for (const [i, row] of rows.entries()) {
      const label = `Break ${i + 1}`;
      const quantity = Number(row.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        return setError(`${label}: the quantity is a whole number above 0.`);
      }
      const cost = numberOrUndefined(row.cost);
      const price = numberOrUndefined(row.price);
      if (Number.isNaN(cost) || (cost !== undefined && cost < 0)) {
        return setError(`${label}: the cost is a number, 0 or more.`);
      }
      if (price === undefined) return setError(`${label}: enter a price.`);
      if (Number.isNaN(price) || price < 0) {
        return setError(`${label}: the price is a number, 0 or more.`);
      }
      const was = spec.qtyBreaks.find((b) => b.quantity === quantity);
      breaks.push({
        quantity,
        // A price nobody typed over is sent back as it was.
        priceEach: perThousand
          ? price / 1000
          : was?.priceEach === price
            ? price
            : roundLinePrice(price),
        ...(showCosts && cost !== undefined ? { totalCostPer1000: cost } : {}),
        ...(was ? { priceFixed: was.priceFixed, minOrderValue: was.minOrderValue } : {}),
      });
    }
    breaks.sort((a, b) => a.quantity - b.quantity);
    if (new Set(breaks.map((b) => b.quantity)).size !== breaks.length) {
      return setError("Two breaks have the same quantity.");
    }
    const belowCost = breaksBelowCost(breaks);
    if (belowCost.length > 0 && !belowCostAccepted) {
      setError(null);
      return setAsking(belowCost);
    }
    setPending(true);
    setError(null);
    const exit = await save({
      payload: {
        specNo: spec.specNo,
        versionNo: spec.versionNo,
        seen: edit.opened.revisions.breaks,
        breaks,
      },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      edit.refused();
      return setError(describeExit(exit));
    }
    toast.success("Price breaks saved");
    onDone();
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Price breaks</DialogTitle>
        <DialogDescription>
          The price at each quantity, up to 10 breaks. An order takes the price of the highest break
          at or below its quantity.
        </DialogDescription>
      </DialogHeader>
      <CadPricesNote spec={spec} />
      <RaisedPricesNote prices={spec.qtyBreaks} />
      {(spec.status === "approved" || spec.status === "live") && <OnSaleNote spec={spec} />}
      <div className="overflow-hidden rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Quantity</TableHead>
              {showCosts && <TableHead>Cost / 1,000{inCad}</TableHead>}
              <TableHead>
                Price {perThousand ? "/ 1,000" : "each"}
                {inCad}
              </TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="text-muted-foreground py-6 text-center">
                  No breaks yet.
                </TableCell>
              </TableRow>
            )}
            {rows.map((row, i) => (
              <TableRow key={row.key}>
                <TableCell>
                  <Input
                    inputMode="numeric"
                    className="tabular"
                    aria-label={`Break ${i + 1} quantity`}
                    value={row.quantity}
                    onChange={(e) => change(row.key, { quantity: e.target.value })}
                  />
                </TableCell>
                {showCosts && (
                  <TableCell>
                    <Input
                      inputMode="decimal"
                      className="tabular"
                      aria-label={`Break ${i + 1} cost per 1,000`}
                      value={row.cost}
                      onChange={(e) => change(row.key, { cost: e.target.value })}
                    />
                  </TableCell>
                )}
                <TableCell>
                  <PriceInput
                    twin={foreignTwin(currency)}
                    stacked
                    inputMode="decimal"
                    className="tabular"
                    aria-label={`Break ${i + 1} price`}
                    value={row.price}
                    onChange={(e) => change(row.key, { price: e.target.value })}
                  />
                </TableCell>
                <TableCell>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove break ${i + 1}`}
                    onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                  >
                    <Trash2Icon />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {edit.notice}
      <ServerError message={error} />
      <DialogFooter className="sm:justify-between">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={rows.length >= 10}
          onClick={() =>
            setRows((current) => [
              ...current,
              { key: nextKey++, quantity: "", cost: "", price: "" },
            ])
          }
        >
          <PlusIcon />
          Add break
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save breaks"}
          </Button>
        </div>
      </DialogFooter>
      <ConfirmDialog
        open={asking.length > 0}
        onOpenChange={(open) => !open && setAsking([])}
        title="Sell below cost?"
        description={belowCostText(asking)}
        confirmLabel="Save below cost"
        cancelLabel="Change the price"
        onConfirm={() => submit(true)}
      />
    </form>
  );
}

/** What changing the prices of an item on sale does, and what it leaves alone. */
function OnSaleNote({ spec }: { readonly spec: SpecDetail }) {
  return (
    <p className="text-muted-foreground text-sm">
      New orders take these prices; orders already entered keep theirs. A price agreed on the{" "}
      <Link
        to="/customers/$code"
        params={{ code: spec.customerCode }}
        search={{ tab: "prices" }}
        className="text-brand font-medium hover:underline"
      >
        customer's price list
      </Link>
      goes before them, except at exactly a break's quantity.
      {spec.versionNo < spec.latestVersion &&
        ` Version ${itemNumber(spec.specNo, spec.latestVersion)} keeps its own prices.`}
    </p>
  );
}

/** A price per piece per 1,000, as typed: the 8 decimals kept of a piece are 5 of it. */
const perThousandOf = (each: number) => Number((each * 1000).toFixed(5));

/* ------------------------------------------------------------------------------------------ */
/* Route                                                                                      */
/* ------------------------------------------------------------------------------------------ */

/** The route of an editable version, with the machines from Setup › Machines. */
export function SpecRouteDialog({
  spec,
  open,
  onOpenChange,
}: {
  readonly spec: SpecDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Route of item {itemNumber(spec.specNo, spec.versionNo)}</DialogTitle>
          <DialogDescription>
            The machines its jobs go through. New jobs copy this route; jobs already raised keep
            theirs.
          </DialogDescription>
        </DialogHeader>
        {open && <SpecRouteForm spec={spec} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SpecRouteForm({
  spec,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setSpecRouteMutation, { mode: "promiseExit" });
  const [seen] = useState(spec.revisions.route);
  const styleId = spec.styleId;
  return (
    <RouteOpsEditor
      route={spec.route}
      // The Laminated panel says which steps make the inner sleeve; a step keeps that
      // wherever it moves.
      carry={(op) => ({ piece: op.piece })}
      onDone={onDone}
      emptyText="No steps: jobs of this item would have nothing to plan."
      hint="Steps run in sequence order. Leave setup, speed or operators blank to use the machine's standard. A step a supplier does keeps the machine it would run on in-house."
      tools={(replace) =>
        styleId !== null && <StyleRouteButton styleId={styleId} replace={replace} />
      }
      onSave={async (route) => {
        const exit = await save({
          payload: { specNo: spec.specNo, versionNo: spec.versionNo, seen, route },
          reactivityKeys: [specsKey],
        });
        if (Exit.isFailure(exit)) return describeExit(exit);
        toast.success("Route saved", {
          description:
            exit.value.route.length === 1 ? "1 step" : `${exit.value.route.length} steps`,
        });
        return null;
      }}
    />
  );
}

/** Loads the style's standard route into the editor (OrderlineBOX "Refresh Process Route"). */
function StyleRouteButton({
  styleId,
  replace,
}: {
  readonly styleId: number;
  readonly replace: (route: ReadonlyArray<RouteOp>) => void;
}) {
  const result = useAtomValue(styleAtom(styleId));
  const style = AsyncResult.isSuccess(result) ? result.value : null;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={!style || style.route.length === 0}
      onClick={() => style && replace(style.route)}
    >
      <CopyIcon />
      {style ? `Use style ${style.styleNo}'s route` : "Use the style's route"}
    </Button>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Charges                                                                                    */
/* ------------------------------------------------------------------------------------------ */

interface ChargeRow {
  readonly key: number;
  readonly description: string;
  readonly unitCode: string;
  readonly price: string;
  /** The charge at each of the version's quantity breaks; blank takes the price. */
  readonly amounts: Readonly<Record<number, string>>;
}

const chargeUnits = [
  { value: "LOT", label: "Per order" },
  { value: "EAC", label: "Each" },
];

/** Additional charges of a version, at any status: plates, dies, set-up and the like. */
export function SpecChargesDialog({
  spec,
  open,
  onOpenChange,
}: {
  readonly spec: SpecDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={spec.qtyBreaks.length > 0 ? "sm:max-w-4xl" : "sm:max-w-xl"}>
        {open && <ChargesForm spec={spec} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ChargesForm({ spec, onDone }: { readonly spec: SpecDetail; readonly onDone: () => void }) {
  const currency = useCustomerCurrency(spec.customerCode);
  const save = useAtomSet(setSpecChargesMutation, { mode: "promiseExit" });
  const chargesOf = (item: SpecDetail): ReadonlyArray<Omit<ChargeRow, "key">> =>
    item.charges.map((c) => ({
      description: c.description,
      unitCode: c.unitCode,
      price: c.price === null ? "" : String(c.price),
      amounts: Object.fromEntries(c.amounts.map((a) => [a.quantity, String(a.amount)])),
    }));
  const [rows, setRows] = useState<Array<ChargeRow>>(() => keyed(chargesOf(spec)));
  const edit = useSharedEdit({
    record: spec,
    valuesOf: (item) => ({ rows: chargesOf(item) }),
    values: { rows: unkeyed(rows) },
    onValues: (theirs) => theirs.rows !== undefined && setRows(keyed(theirs.rows)),
    fields: {
      rows: {
        name: "Charges",
        show: (charges) => charges.map((c) => `${c.description} ${c.price}`).join(", ") || "none",
      },
    },
  });
  const breakQtys = [...new Set(spec.qtyBreaks.map((b) => b.quantity))].sort((a, b) => a - b);
  const [pending, setPending] = useState(false);
  useDirtyDialog(edit.dirty);
  useSavingDialog(pending);
  const [error, setError] = useState<string | null>(null);
  const change = (key: number, patch: Partial<ChargeRow>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const submit = async () => {
    const charges: Array<SpecChargeInput> = [];
    for (const [i, row] of rows.entries()) {
      const label = `Charge ${i + 1}`;
      if (!row.description.trim()) return setError(`${label}: describe the charge.`);
      const price = numberOrUndefined(row.price);
      if (price === undefined || Number.isNaN(price) || price < 0) {
        return setError(`${label}: the price is a number, 0 or more.`);
      }
      const amounts: Array<{ quantity: number; amount: number }> = [];
      for (const quantity of breakQtys) {
        const amount = numberOrUndefined(row.amounts[quantity] ?? "");
        if (amount === undefined) continue;
        if (Number.isNaN(amount) || amount < 0) {
          return setError(
            `${label}: the amount at ${quantity.toLocaleString("en-CA")} is a number, 0 or more.`,
          );
        }
        amounts.push({ quantity, amount });
      }
      charges.push({ description: row.description.trim(), unitCode: row.unitCode, price, amounts });
    }
    setPending(true);
    setError(null);
    const exit = await save({
      payload: {
        specNo: spec.specNo,
        versionNo: spec.versionNo,
        seen: edit.opened.revisions.charges,
        charges,
      },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      edit.refused();
      return setError(describeExit(exit));
    }
    toast.success("Charges saved");
    onDone();
  };

  const unitOptions = (current: string) => [
    ...chargeUnits,
    ...(chargeUnits.some((u) => u.value === current) ? [] : [{ value: current, label: current }]),
  ];

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Additional charges</DialogTitle>
        <DialogDescription>
          Plates, dies and other one-off costs the customer pays. Orders for this item carry them.
          {breakQtys.length > 0 &&
            " Give an amount at a quantity break when the charge changes with the quantity; left blank, the break takes the price."}
        </DialogDescription>
      </DialogHeader>
      <div className="overflow-hidden rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Description</TableHead>
              <TableHead className="w-32">Charged</TableHead>
              <TableHead className="w-28">Price</TableHead>
              {breakQtys.map((q) => (
                <TableHead key={q} className="w-24 text-right tabular">
                  {q.toLocaleString("en-CA")}+
                </TableHead>
              ))}
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={4 + breakQtys.length}
                  className="text-muted-foreground py-6 text-center"
                >
                  No charges.
                </TableCell>
              </TableRow>
            )}
            {rows.map((row, i) => (
              <TableRow key={row.key}>
                <TableCell>
                  <Input
                    aria-label={`Charge ${i + 1} description`}
                    value={row.description}
                    placeholder="Print plates"
                    onChange={(e) => change(row.key, { description: e.target.value })}
                  />
                </TableCell>
                <TableCell>
                  <Select
                    value={row.unitCode}
                    onValueChange={(unitCode) => change(row.key, { unitCode })}
                  >
                    <SelectTrigger className="w-full" aria-label={`Charge ${i + 1} charged`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {unitOptions(row.unitCode).map((u) => (
                        <SelectItem key={u.value} value={u.value}>
                          {u.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  <PriceInput
                    twin={foreignTwin(currency)}
                    stacked
                    inputMode="decimal"
                    className="tabular"
                    aria-label={`Charge ${i + 1} price`}
                    value={row.price}
                    onChange={(e) => change(row.key, { price: e.target.value })}
                  />
                </TableCell>
                {breakQtys.map((q) => (
                  <TableCell key={q}>
                    <PriceInput
                      twin={foreignTwin(currency)}
                      stacked
                      inputMode="decimal"
                      className="tabular"
                      aria-label={`Charge ${i + 1} at ${q.toLocaleString("en-CA")}`}
                      placeholder={row.price}
                      value={row.amounts[q] ?? ""}
                      onChange={(e) =>
                        change(row.key, { amounts: { ...row.amounts, [q]: e.target.value } })
                      }
                    />
                  </TableCell>
                ))}
                <TableCell>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove charge ${i + 1}`}
                    onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                  >
                    <Trash2Icon />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {edit.notice}
      <ServerError message={error} />
      <DialogFooter className="sm:justify-between">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            setRows((current) => [
              ...current,
              { key: nextKey++, description: "", unitCode: "LOT", price: "", amounts: {} },
            ])
          }
        >
          <PlusIcon />
          Add charge
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save charges"}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}
