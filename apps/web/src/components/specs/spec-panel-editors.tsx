import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  roundLinePrice,
  type SpecChargeInput,
  type SpecDetail,
  type SpecQtyBreakInput,
  unitChoice,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CopyIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { ConfirmDialog, useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { DialogHead, submits } from "@/components/dialog-parts";
import { type RouteOp, RouteOpsEditor } from "@/components/estimating/route-ops-editor";
import { PriceInput } from "@/components/price-input";
import { Refusal } from "@/components/refusal";
import { useSharedEdit } from "@/components/shared-edit";
import { CadPricesNote, RaisedPricesNote } from "@/components/specs/break-price";
import { belowCostText, breaksBelowCost } from "@/components/specs/spec-readiness";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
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
import { foreignTwin, type PriceTwin } from "@/lib/price-twin";
import { type Save, useSave } from "@/lib/use-save";
import { styleAtom } from "@/rpc/estimating";
import {
  setSpecChargesMutation,
  setSpecQtyBreaksMutation,
  setSpecRouteMutation,
  specsKey,
} from "@/rpc/specs";
import { type SpecFormProps, specDialog } from "./spec-dialog";

/** NaN for what is not a number. */
const numberOrUndefined = (text: string) => (text.trim() === "" ? undefined : Number(text));

type Keyed<T> = T & { readonly key: number };
let nextKey = 1;
const keyed = <T extends object>(rows: ReadonlyArray<T>): Array<Keyed<T>> =>
  rows.map((row) => ({ ...row, key: nextKey++ }));

/** Rows typed over in a table; a colleague's come in live, and the server refuses to save over them. */
function useRows<T extends object>(
  spec: SpecDetail,
  rowsOf: (spec: SpecDetail) => ReadonlyArray<T>,
  name: string,
  show: (row: T) => string,
) {
  const [rows, setRows] = useState(() => keyed(rowsOf(spec)));
  const edit = useSharedEdit({
    record: spec,
    valuesOf: (item) => ({ rows: rowsOf(item) }),
    values: { rows: rows.map(({ key: _, ...row }) => row as unknown as T) },
    onValues: (theirs) => theirs.rows !== undefined && setRows(keyed(theirs.rows)),
    fields: { rows: { name, show: (all) => all.map(show).join(", ") || "none" } },
  });
  useDirtyDialog(edit.dirty);
  return {
    rows,
    edit,
    change: (key: number, patch: Partial<T>) =>
      setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r))),
    remove: (key: number) => setRows((current) => current.filter((r) => r.key !== key)),
    add: (row: T) => setRows((current) => [...current, ...keyed([row])]),
  };
}

/** The form round such rows: `children` gives a row's cells, before the one that removes it. */
function RowsForm<T extends object>({
  title,
  hint,
  what,
  heads,
  table,
  blank,
  full = false,
  state,
  onSave,
  onDone,
  notes,
  after,
  children,
}: {
  readonly title: string;
  readonly hint: ReactNode;
  /** "break", "charge": names the buttons. */
  readonly what: string;
  readonly heads: ReactNode;
  readonly table: ReturnType<typeof useRows<T>> & { readonly span: number };
  /** What a new row starts as. */
  readonly blank: T;
  readonly full?: boolean;
  readonly state: Pick<Save<never, unknown>, "busy" | "error">;
  readonly onSave: () => unknown;
  readonly onDone: () => void;
  readonly notes?: ReactNode;
  readonly after?: ReactNode;
  readonly children: (
    row: Keyed<T>,
    name: string,
    change: (patch: Partial<T>) => void,
  ) => ReactNode;
}) {
  useSavingDialog(state.busy);
  return (
    <form noValidate className="grid gap-4" onSubmit={submits(onSave)}>
      <DialogHead title={title}>{hint}</DialogHead>
      {notes}
      <div className="overflow-hidden rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              {heads}
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={table.span} className="text-muted-foreground py-6 text-center">
                  {what === "break" ? "No breaks yet." : "No charges."}
                </TableCell>
              </TableRow>
            )}
            {table.rows.map((row, i) => (
              <TableRow key={row.key}>
                {children(row, `${what === "break" ? "Break" : "Charge"} ${i + 1}`, (patch) =>
                  table.change(row.key, patch),
                )}
                <TableCell>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${what} ${i + 1}`}
                    onClick={() => table.remove(row.key)}
                  >
                    <Trash2Icon />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {table.edit.notice}
      <Refusal message={state.error} />
      <DialogFooter className="sm:justify-between">
        <Button variant="outline" size="sm" disabled={full} onClick={() => table.add(blank)}>
          <PlusIcon />
          Add {what}
        </Button>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onDone} disabled={state.busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={state.busy}>
            {state.busy ? "Saving…" : `Save ${what}s`}
          </Button>
        </div>
      </DialogFooter>
      {after}
    </form>
  );
}

function BoxCell({
  twin = null,
  onValue,
  ...input
}: {
  /** For a price: the customer's other currency. */
  readonly twin?: PriceTwin | null;
  readonly onValue: (value: string) => void;
} & Omit<ComponentProps<typeof PriceInput>, "onChange" | "twin">) {
  return (
    <TableCell>
      <PriceInput twin={twin} onChange={(e) => onValue(e.target.value)} {...input} />
    </TableCell>
  );
}

/**
 * The quantity breaks of a version, at any status: quantity, cost per 1,000 (with `costs.view`)
 * and the price (each, or per 1,000 for a THO-priced spec). The server works out the markup.
 * A break kept at the same quantity keeps its fixed-price pin and minimum order value.
 */
export const QtyBreaksDialog = specDialog(QtyBreaksForm, { className: "sm:max-w-xl" });

function QtyBreaksForm({ spec, onDone }: SpecFormProps) {
  const twin = foreignTwin(useCustomerCurrency(spec.customerCode));
  const showCosts = useAccess().can("costs.view");
  const perThousand = spec.priceUnitCode === "THO";
  const inCad = spec.currencyCode === "CAD" ? "" : " (CAD)";
  const table = useRows(
    spec,
    (item) =>
      item.qtyBreaks.map((b) => ({
        quantity: String(b.quantity),
        cost: b.totalCostPer1000 === null ? "" : String(b.totalCostPer1000),
        price:
          b.priceEach === null
            ? ""
            : String(perThousand ? perThousandOf(b.priceEach) : b.priceEach),
      })),
    "Price breaks",
    (b) => `${b.quantity} at ${b.price}`,
  );
  const save = useSave(setSpecQtyBreaksMutation, [specsKey]);
  /** The breaks typed that sell for less than they cost, while asking whether to save them. */
  const [asking, setAsking] = useState<ReadonlyArray<SpecQtyBreakInput>>([]);

  const submit = async (belowCostAccepted = false) => {
    const breaks: Array<SpecQtyBreakInput> = [];
    for (const [i, row] of table.rows.entries()) {
      const label = `Break ${i + 1}`;
      const quantity = Number(row.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        return save.refuse(`${label}: the quantity is a whole number above 0.`);
      }
      const cost = numberOrUndefined(row.cost);
      const price = numberOrUndefined(row.price);
      if (cost !== undefined && !isAmount(cost)) {
        return save.refuse(`${label}: the cost is a number, 0 or more.`);
      }
      if (price === undefined) return save.refuse(`${label}: enter a price.`);
      if (!isAmount(price)) return save.refuse(`${label}: the price is a number, 0 or more.`);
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
      return save.refuse("Two breaks have the same quantity.");
    }
    const belowCost = breaksBelowCost(breaks);
    if (belowCost.length > 0 && !belowCostAccepted) {
      save.refuse(null);
      return setAsking(belowCost);
    }
    const { specNo, versionNo } = spec;
    const seen = table.edit.opened.revisions.breaks;
    if (!(await save.run({ specNo, versionNo, seen, breaks }))) return table.edit.refused();
    toast.success("Price breaks saved");
    onDone();
  };

  return (
    <RowsForm
      title="Price breaks"
      hint="The price at each quantity, up to 10 breaks. An order takes the price of the highest break at or below its quantity."
      what="break"
      heads={
        <>
          <TableHead>Quantity</TableHead>
          {showCosts && <TableHead>Cost / 1,000{inCad}</TableHead>}
          <TableHead>
            Price {perThousand ? "/ 1,000" : "each"}
            {inCad}
          </TableHead>
        </>
      }
      table={{ ...table, span: 4 }}
      blank={{ quantity: "", cost: "", price: "" }}
      full={table.rows.length >= 10}
      state={save}
      onSave={submit}
      onDone={onDone}
      notes={
        <>
          <CadPricesNote spec={spec} />
          <RaisedPricesNote prices={spec.qtyBreaks} />
          {(spec.status === "approved" || spec.status === "live") && <OnSaleNote spec={spec} />}
        </>
      }
      after={
        <ConfirmDialog
          open={asking.length > 0}
          onOpenChange={(open) => !open && setAsking([])}
          title="Sell below cost?"
          description={belowCostText(asking)}
          confirmLabel="Save below cost"
          cancelLabel="Change the price"
          onConfirm={() => submit(true)}
        />
      }
    >
      {(row, name, change) => (
        <>
          <BoxCell
            inputMode="numeric"
            className="tabular"
            aria-label={`${name} quantity`}
            value={row.quantity}
            onValue={(quantity) => change({ quantity })}
          />
          {showCosts && (
            <BoxCell
              inputMode="decimal"
              className="tabular"
              aria-label={`${name} cost per 1,000`}
              value={row.cost}
              onValue={(cost) => change({ cost })}
            />
          )}
          <BoxCell
            twin={twin}
            inputMode="decimal"
            className="tabular"
            aria-label={`${name} price`}
            value={row.price}
            onValue={(price) => change({ price })}
          />
        </>
      )}
    </RowsForm>
  );
}

const isAmount = (n: number) => Number.isFinite(n) && n >= 0;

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

/** The route of an editable version, with the machines from Setup › Machines. */
export const SpecRouteDialog = specDialog(SpecRouteForm, (spec) => ({
  className: "sm:max-w-5xl",
  title: <>Route of item {itemNumber(spec.specNo, spec.versionNo)}</>,
  hint: "The machines its jobs go through. New jobs copy this route; jobs already raised keep theirs.",
}));

function SpecRouteForm({ spec, onDone }: SpecFormProps) {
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

/** Additional charges of a version, at any status: plates, dies, set-up and the like. */
export const SpecChargesDialog = specDialog(ChargesForm, (spec) => ({
  className: spec.qtyBreaks.length > 0 ? "sm:max-w-4xl" : "sm:max-w-xl",
}));

interface ChargeRow {
  readonly description: string;
  readonly unitCode: string;
  readonly price: string;
  /** The charge at each of the version's quantity breaks; blank takes the price. */
  readonly amounts: Readonly<Record<number, string>>;
}

const perBreak = (quantity: number) => quantity.toLocaleString("en-CA");

function ChargesForm({ spec, onDone }: SpecFormProps) {
  const twin = foreignTwin(useCustomerCurrency(spec.customerCode));
  const table = useRows<ChargeRow>(
    spec,
    (item) =>
      item.charges.map((c) => ({
        description: c.description,
        unitCode: c.unitCode,
        price: c.price === null ? "" : String(c.price),
        amounts: Object.fromEntries(c.amounts.map((a) => [a.quantity, String(a.amount)])),
      })),
    "Charges",
    (c) => `${c.description} ${c.price}`,
  );
  const save = useSave(setSpecChargesMutation, [specsKey]);
  const breakQtys = [...new Set(spec.qtyBreaks.map((b) => b.quantity))].sort((a, b) => a - b);

  const submit = async () => {
    const charges: Array<SpecChargeInput> = [];
    for (const [i, row] of table.rows.entries()) {
      const label = `Charge ${i + 1}`;
      if (!row.description.trim()) return save.refuse(`${label}: describe the charge.`);
      const price = numberOrUndefined(row.price);
      if (price === undefined || !isAmount(price)) {
        return save.refuse(`${label}: the price is a number, 0 or more.`);
      }
      const amounts: Array<{ quantity: number; amount: number }> = [];
      for (const quantity of breakQtys) {
        const amount = numberOrUndefined(row.amounts[quantity] ?? "");
        if (amount === undefined) continue;
        if (!isAmount(amount)) {
          return save.refuse(
            `${label}: the amount at ${perBreak(quantity)} is a number, 0 or more.`,
          );
        }
        amounts.push({ quantity, amount });
      }
      charges.push({ description: row.description.trim(), unitCode: row.unitCode, price, amounts });
    }
    const { specNo, versionNo } = spec;
    const seen = table.edit.opened.revisions.charges;
    if (!(await save.run({ specNo, versionNo, seen, charges }))) return table.edit.refused();
    toast.success("Charges saved");
    onDone();
  };

  return (
    <RowsForm
      title="Additional charges"
      hint={`Plates, dies and other one-off costs the customer pays. Orders for this item carry them.${
        breakQtys.length > 0
          ? " Give an amount at a quantity break when the charge changes with the quantity; left blank, the break takes the price."
          : ""
      }`}
      what="charge"
      heads={
        <>
          <TableHead>Description</TableHead>
          <TableHead className="w-32">Charged</TableHead>
          <TableHead className="w-28">Price</TableHead>
          {breakQtys.map((q) => (
            <TableHead key={q} className="w-24 text-right tabular">
              {perBreak(q)}+
            </TableHead>
          ))}
        </>
      }
      table={{ ...table, span: 4 + breakQtys.length }}
      blank={{ description: "", unitCode: "LOT", price: "", amounts: {} }}
      state={save}
      onSave={submit}
      onDone={onDone}
    >
      {(row, name, change) => (
        <>
          <BoxCell
            aria-label={`${name} description`}
            value={row.description}
            placeholder="Print plates"
            onValue={(description) => change({ description })}
          />
          <TableCell>
            <Choice
              value={row.unitCode}
              onChange={(unitCode) => change({ unitCode })}
              options={[
                ["LOT", "Once"],
                ["EAC", "Each"],
                !["LOT", "EAC"].includes(row.unitCode) && [row.unitCode, unitChoice(row.unitCode)],
              ]}
              className="w-full"
              aria-label={`${name} charged`}
            />
          </TableCell>
          <BoxCell
            twin={twin}
            inputMode="decimal"
            className="tabular"
            aria-label={`${name} price`}
            value={row.price}
            onValue={(price) => change({ price })}
          />
          {breakQtys.map((q) => (
            <BoxCell
              key={q}
              twin={twin}
              inputMode="decimal"
              className="tabular"
              aria-label={`${name} at ${perBreak(q)}`}
              placeholder={row.price}
              value={row.amounts[q] ?? ""}
              onValue={(amount) => change({ amounts: { ...row.amounts, [q]: amount } })}
            />
          ))}
        </>
      )}
    </RowsForm>
  );
}
