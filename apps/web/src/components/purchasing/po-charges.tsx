import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { PurchaseOrder } from "@rl-one/domain";
import { HOME_PRICE_CURRENCY } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { useDirtyDialog } from "@/components/confirm";
import { DataTable } from "@/components/data-table";
import { fillColumn, OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import { round2, rowKey, typedNumber } from "@/components/purchasing/supplier-invoice-parts";
import { ErrorNote } from "@/components/purchasing/supplier-returns";
import { useSharedEdit } from "@/components/shared-edit";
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
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { formatMoneyIn } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { queryIf } from "@/rpc/allowed";
import { purchasingKey, setPurchaseOrderChargesAtom } from "@/rpc/purchasing";
import { landedCostsAtom, supplierChargesAtom } from "@/rpc/supplier-invoices";

/**
 * What the supplier charges on the PO beside its lines (a tariff, freight, ink, a setup), and
 * what every charge on it comes to: duty and a broker's fee are billed by others.
 */
export function PoChargesPanel({ order }: { readonly order: PurchaseOrder }) {
  const { can, canCall } = useAccess();
  const [editing, setEditing] = useState(false);
  const mayEdit =
    canCall("setPurchaseOrderCharges") &&
    can("costs.view") &&
    order.status !== "cancelled" &&
    order.printedAt === null;
  const result = useAtomValue(
    queryIf(canCall("listLandedCosts") && can("costs.view"), () =>
      landedCostsAtom({ poNo: order.poNo }),
    ),
  );
  const landed = AsyncResult.isSuccess(result) ? result.value?.[0] : undefined;
  // Those on the PO itself are listed above, so only what other invoices charge is added.
  const others =
    landed?.charges.filter(
      (c) =>
        c.invoiceId !== null &&
        !order.charges.some((o) => o.invoiceId === c.invoiceId && o.description === c.description),
    ) ?? [];
  if (order.charges.length === 0 && others.length === 0 && !mayEdit) return null;
  return (
    <Panel
      title="Charges"
      action={
        mayEdit ? (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <PencilIcon />
            {order.charges.length === 0 ? "Add charges" : "Edit charges"}
          </Button>
        ) : undefined
      }
    >
      {order.charges.length === 0 && others.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          None. Add the tariff, freight, ink or setup the supplier adds to this order.
        </p>
      ) : (
        <div data-testid="po-charges">
          <DataTable
            rows={[
              ...order.charges.map((c) => ({
                key: `po-${c.id}`,
                description: c.description,
                invoiceId: c.invoiceId,
                invoice: c.invoiceId === null ? "" : `on invoice ${c.invoiceNo}`,
                value: c.value === null ? "" : formatMoneyIn(c.value, order),
              })),
              ...others.map((c) => ({
                key: `${c.invoiceId}|${c.description}`,
                description: c.description,
                invoiceId: c.invoiceId,
                invoice: `${c.supplierCode} ${c.invoiceNo}`,
                value:
                  c.value === null
                    ? "No exchange rate"
                    : formatMoneyIn(c.value, HOME_PRICE_CURRENCY),
              })),
            ]}
            rowKey={(c) => c.key}
            label="Charges"
            columns={[
              {
                header: "Charge",
                className: fillColumn,
                cell: (c) => <OneLine fill text={c.description} />,
              },
              {
                header: "Invoice",
                cell: (c) =>
                  c.invoiceId === null ? (
                    <OneLine />
                  ) : (
                    <InvoiceRef id={c.invoiceId} text={c.invoice} />
                  ),
              },
              { header: "Value", numeric: true, cell: (c) => c.value || "—" },
            ]}
          />
        </div>
      )}
      {landed?.noRate && (
        <p className="text-warning-ink mt-3 border-t pt-3 text-sm" data-testid="po-landed-no-rate">
          No exchange rate, so what the goods landed at in Canadian dollars isn't known.
        </p>
      )}
      {landed && landed.landed !== null && landed.goods !== null && landed.goods > 0 && (
        <p className="text-muted-foreground mt-3 border-t pt-3 text-sm" data-testid="po-landed">
          Goods received {formatMoneyIn(landed.goods, HOME_PRICE_CURRENCY)}
          {landed.priceDifference !== null &&
            Math.abs(landed.priceDifference) >= 0.005 &&
            ` at the PO price, billed ${formatMoneyIn(Math.abs(landed.priceDifference), HOME_PRICE_CURRENCY)} ${landed.priceDifference > 0 ? "over" : "under"} it`}
          , landed{" "}
          <span className="text-foreground font-medium">
            {formatMoneyIn(landed.landed, HOME_PRICE_CURRENCY)}
          </span>
          {landed.jobNos.length > 0 &&
            `. The charges are shared by value between ${landed.jobNos.length === 1 ? "its job's lines" : `its ${landed.jobNos.length} jobs`}`}
          .
        </p>
      )}
      {mayEdit && (
        <Dialog open={editing} onOpenChange={setEditing}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Charges on PO {order.poNo}</DialogTitle>
              <DialogDescription>
                What the supplier adds beside the lines, in {order.currencyCode}. They print on the
                PO and are waiting to be billed when its invoice is matched.
              </DialogDescription>
            </DialogHeader>
            {editing && <ChargesForm order={order} onDone={() => setEditing(false)} />}
          </DialogContent>
        </Dialog>
      )}
    </Panel>
  );
}

function InvoiceRef({ id, text }: { readonly id: number; readonly text: string }) {
  return (
    <Link
      to="/supplier-invoices/$id"
      params={{ id: String(id) }}
      className="underline-offset-4 hover:underline"
    >
      {text}
    </Link>
  );
}

interface Row {
  readonly key: number;
  readonly id?: number;
  readonly type: string;
  readonly description: string;
  readonly value: string;
  /** Kept as it is: a supplier invoice bills it. */
  readonly billed: boolean;
}

const chargesOf = (order: PurchaseOrder): ReadonlyArray<Omit<Row, "key">> =>
  order.charges.map((c) => ({
    id: c.id,
    type: c.chargeType ?? "",
    description: c.description,
    value: c.value === null ? "" : c.value.toFixed(2),
    billed: c.invoiceId !== null,
  }));

function ChargesForm({
  order,
  onDone,
}: {
  readonly order: PurchaseOrder;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setPurchaseOrderChargesAtom, { mode: "promiseExit" });
  const types = AsyncResult.getOrElse(useAtomValue(supplierChargesAtom), () => []);
  const blank = (): Row => ({
    key: rowKey(),
    type: "",
    description: "",
    value: "",
    billed: false,
  });
  const rowsOf = (charges: ReadonlyArray<Omit<Row, "key">>): ReadonlyArray<Row> =>
    charges.length === 0 ? [blank()] : charges.map((c) => ({ key: rowKey(), ...c }));
  const [rows, setRows] = useState(() => rowsOf(chargesOf(order)));
  const edit = useSharedEdit({
    record: order,
    valuesOf: (o) => ({ charges: chargesOf(o) }),
    values: {
      charges: rows
        .filter((r) => r.id !== undefined || r.description.trim() !== "" || r.value.trim() !== "")
        .map(({ key: _, ...charge }) => charge),
    },
    onValues: (theirs) => theirs.charges !== undefined && setRows(rowsOf(theirs.charges)),
    fields: {
      charges: {
        name: "Charges",
        show: (charges) => charges.map((c) => `${c.description} ${c.value}`).join(", ") || "none",
      },
    },
  });
  const currency = useCadRates().buying(order);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDirtyDialog(edit.dirty);
  const set = (key: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const choose = (row: Row, code: string) => {
    const was = types.find((t) => t.code === row.type);
    const next = types.find((t) => t.code === code);
    const keep = row.description.trim() !== "" && row.description !== was?.description;
    set(row.key, { type: code, ...(keep ? {} : { description: next?.description || code }) });
  };

  const submit = async () => {
    const charges = [];
    for (const row of rows) {
      const value = typedNumber(row.value);
      if (row.description.trim() === "" && value === null) continue;
      if (row.description.trim() === "" || value === null || !(value >= 0)) {
        return setError("Give each charge a description and an amount.");
      }
      charges.push({
        ...(row.id === undefined ? {} : { id: row.id }),
        ...(row.type ? { chargeType: row.type } : {}),
        description: row.description.trim(),
        value: round2(value),
      });
    }
    setBusy(true);
    setError(null);
    const exit = await save({
      payload: {
        poNo: order.poNo,
        charges,
        // Staff who don't see what a charge costs have no value of it to compare.
        opened: {
          charges: edit.opened.charges.map(({ id, chargeType, description, value }) => ({
            id,
            chargeType,
            description,
            ...(value === null ? {} : { value }),
          })),
        },
      },
      reactivityKeys: [purchasingKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      edit.refused();
      return setError(describeExit(exit));
    }
    toast.success(`Charges on PO ${order.poNo} saved`);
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
      <div className="grid gap-2">
        {rows.map((row, i) => (
          <div key={row.key} className="flex flex-wrap items-center gap-2">
            {types.length > 0 && (
              <Select
                value={row.type}
                disabled={row.billed}
                onValueChange={(code) => choose(row, code)}
              >
                <SelectTrigger className="w-44" aria-label={`Charge type, ${i + 1}`}>
                  <SelectValue placeholder="Type of charge" />
                </SelectTrigger>
                <SelectContent>
                  {row.type !== "" && !types.some((t) => t.code === row.type) && (
                    <SelectItem value={row.type}>{row.type}</SelectItem>
                  )}
                  {types.map((t) => (
                    <SelectItem key={t.code} value={t.code}>
                      {t.description || t.code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Input
              aria-label={`Charge description, ${i + 1}`}
              className="min-w-40 flex-1"
              maxLength={200}
              disabled={row.billed}
              value={row.description}
              onChange={(e) => set(row.key, { description: e.target.value })}
            />
            <PriceInput
              twin={cadTwin(currency)}
              decimals={2}
              aria-label={`Charge value, ${i + 1}`}
              className="w-28 text-right"
              inputMode="decimal"
              disabled={row.billed}
              value={row.value}
              onChange={(e) => set(row.key, { value: e.target.value })}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={row.billed}
              aria-label={`Remove charge ${i + 1}`}
              onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
            >
              <Trash2Icon />
            </Button>
          </div>
        ))}
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRows((prev) => [...prev, blank()])}
          >
            <PlusIcon />
            Add charge
          </Button>
        </div>
      </div>
      {edit.notice}
      <ErrorNote message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save charges
        </Button>
      </DialogFooter>
    </form>
  );
}
