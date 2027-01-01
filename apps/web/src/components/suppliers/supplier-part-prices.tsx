import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  HOME_CURRENCY,
  type PriceCurrency,
  type PurchasablePart,
  type ReferenceCode,
  type SupplierPartPrice,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CircleAlertIcon,
  EllipsisIcon,
  Loader2Icon,
  PackageIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { EmptyMessage, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { PartLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import { PartPicker } from "@/components/purchasing/po-line-dialog";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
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
import { describeExit } from "@/lib/errors";
import { formatDate, formatMoneyIn, formatNumber, price as unitPrice } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { openedWith } from "@/lib/shared-edit";
import { perWord } from "@/lib/units";
import {
  deleteSupplierPartPriceAtom,
  purchasingKey,
  supplierPartPricesAtom,
  upsertSupplierPartPriceAtom,
} from "@/rpc/purchasing";
import { unitCodesAtom } from "@/rpc/stock";

const NUMBER = /^\s*\d+(\.\d+)?\s*$/;

const priceColumns = (
  supplierCode: string,
  currency: PriceCurrency,
  canEdit: boolean,
): ReadonlyArray<Column<SupplierPartPrice>> => [
  {
    header: "Part",
    cell: (p) => (
      <OneLine text={p.partNo}>
        <PartLink partId={p.partId}>{p.partNo}</PartLink>
      </OneLine>
    ),
    sort: (p) => p.partNo,
  },
  {
    header: "Description",
    className: fillColumn,
    cell: (p) => <OneLine fill text={p.description} />,
    sort: (p) => p.description,
  },
  {
    header: "Supplier ref",
    priority: 1,
    cell: (p) => <OneLine text={p.supplierRef} />,
    sort: (p) => p.supplierRef,
  },
  {
    header: "Pack size",
    priority: 2,
    cell: (p) => (p.packSize === null ? "—" : formatNumber(p.packSize)),
    numeric: true,
    sort: (p) => p.packSize,
  },
  {
    header: "Price",
    cell: (p) => (
      <span className="font-medium">
        {p.price === null
          ? "—"
          : `${formatMoneyIn(p.price, currency, unitPrice)}${currency.currencyCode === HOME_CURRENCY ? ` ${HOME_CURRENCY}` : ""}`}
        <span className="text-muted-foreground font-normal"> / {perWord(p.unitCode)}</span>
      </span>
    ),
    numeric: true,
    sort: (p) => p.price,
  },
  {
    header: "Updated",
    priority: 3,
    cell: (p) => formatDate(p.updatedAt),
    sort: (p) => p.updatedAt,
  },
  ...(canEdit
    ? [
        {
          header: "",
          className: "text-right",
          cell: (p: SupplierPartPrice) => (
            <PriceActions supplierCode={supplierCode} price={p} currency={currency} />
          ),
        },
      ]
    : []),
];

/**
 * What a supplier charges for each bought-in product. A stocked-product PO line takes its
 * price, unit, pack size and supplier ref from here.
 */
export function SupplierPartPrices({
  supplierCode,
  currency,
}: {
  readonly supplierCode: string;
  readonly currency: PriceCurrency;
}) {
  const { canCall } = useAccess();
  const canEdit = canCall("upsertSupplierPartPrice");
  const [adding, setAdding] = useState(false);
  const result = useAtomValue(supplierPartPricesAtom(supplierCode));
  return (
    <Panel
      title="Product prices"
      description="Bought-in products this supplier sells, and what it charges."
      action={
        canEdit && (
          <Button variant="outline" size="sm" className="h-8" onClick={() => setAdding(true)}>
            <PlusIcon />
            Add price
          </Button>
        )
      }
    >
      {AsyncResult.builder(result)
        .onInitial(() => (
          <div className="space-y-2">
            <Skeleton className="h-10" />
          </div>
        ))
        .onFailure(() => <EmptyMessage icon={CircleAlertIcon} title="Couldn't load the prices" />)
        .onSuccess((prices) =>
          prices.length === 0 ? (
            <EmptyMessage
              icon={PackageIcon}
              title="No product prices"
              description="Stocked-product PO lines for this supplier start at 0.00 until a price is on file."
            />
          ) : (
            <DataTable
              rows={prices}
              columns={priceColumns(supplierCode, currency, canEdit)}
              rowKey={(p) => p.id}
            />
          ),
        )
        .render()}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add product price</DialogTitle>
            <DialogDescription>
              What this supplier charges for a bought-in product.
            </DialogDescription>
          </DialogHeader>
          {adding && (
            <PriceForm
              supplierCode={supplierCode}
              currency={currency}
              onDone={() => setAdding(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

function PriceActions({
  supplierCode,
  price,
  currency,
}: {
  readonly supplierCode: string;
  readonly price: SupplierPartPrice;
  readonly currency: PriceCurrency;
}) {
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const close = (open: boolean) => !open && setDialog(null);
  const remove = useAtomSet(deleteSupplierPartPriceAtom, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const confirmDelete = async () => {
    const exit = await remove({ payload: { id: price.id }, reactivityKeys: [purchasingKey] });
    const message = describeExit(exit);
    if (message) return setError(message);
    toast.success(`Price for ${price.partNo} deleted`);
    setDialog(null);
  };
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Actions for the price of ${price.partNo}`}
          >
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuItem onSelect={() => setDialog("edit")}>
            <PencilIcon />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialog === "edit"} onOpenChange={close}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit price for {price.partNo}</DialogTitle>
            <DialogDescription>{price.description}</DialogDescription>
          </DialogHeader>
          {dialog === "edit" && (
            <PriceForm
              supplierCode={supplierCode}
              currency={currency}
              price={price}
              onDone={() => setDialog(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "delete"} onOpenChange={close}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete the price for {price.partNo}?</DialogTitle>
            <DialogDescription>
              New PO lines will start at 0.00. Existing lines keep theirs.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={confirmDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

interface PriceValues {
  readonly amount: string;
  readonly unitCode: string;
  readonly packSize: string;
  readonly supplierRef: string;
}

type PriceRecord = Pick<SupplierPartPrice, keyof SupplierPartPrice>;

const priceValues = (price: PriceRecord | undefined): PriceValues => ({
  amount: String(price?.price ?? ""),
  unitCode: price?.unitCode ?? "EAC",
  packSize: String(price?.packSize ?? ""),
  supplierRef: price?.supplierRef ?? "",
});

/** Stands for the record while the form adds one: nobody else can have it open. */
const NEW_PRICE = {} as PriceRecord;

function PriceForm({
  supplierCode,
  currency,
  price,
  onDone,
}: {
  readonly supplierCode: string;
  readonly currency: PriceCurrency;
  readonly price?: SupplierPartPrice;
  readonly onDone: () => void;
}) {
  const ids = { price: useId(), unit: useId(), pack: useId(), ref: useId() };
  const upsert = useAtomSet(upsertSupplierPartPriceAtom, { mode: "promiseExit" });
  const units = AsyncResult.getOrElse(
    useAtomValue(unitCodesAtom),
    () => [] as ReadonlyArray<ReferenceCode>,
  );
  const [part, setPart] = useState<PurchasablePart | null>(null);
  const [values, setValues] = useState(() => priceValues(price));
  const { amount, unitCode, packSize, supplierRef } = values;
  const set = (patch: Partial<PriceValues>) => setValues((prev) => ({ ...prev, ...patch }));
  const shared = useSharedEdit<PriceRecord, PriceValues>({
    record: price ?? NEW_PRICE,
    valuesOf: (record) => priceValues(record === NEW_PRICE ? undefined : record),
    values,
    onValues: set,
    fields: {
      amount: { name: "Price", show: (text) => text },
      unitCode: { name: "Per", show: (code) => code },
      packSize: { name: "Pack size", show: (text) => text },
      supplierRef: { name: "Supplier ref", show: (text) => text },
    },
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (p: PurchasablePart) => {
    setPart(p);
    set({
      unitCode: p.supplierUnitCode ?? p.unitCode,
      ...(p.supplierPrice === null ? {} : { amount: String(p.supplierPrice) }),
      ...(p.packSize === null ? {} : { packSize: String(p.packSize) }),
      ...(p.supplierRef ? { supplierRef: p.supplierRef } : {}),
    });
  };

  const submit = async () => {
    setError(null);
    const partId = price?.partId ?? part?.partId;
    if (partId === undefined) return setError("Choose the product.");
    if (!NUMBER.test(amount)) return setError("Enter the price as a number.");
    if (packSize.trim() !== "" && !(NUMBER.test(packSize) && Number(packSize) > 0)) {
      return setError("Enter the pack size as a number, or leave it blank.");
    }
    setBusy(true);
    const exit = await upsert({
      payload: {
        supplierCode,
        partId,
        price: Number(amount),
        unitCode,
        packSize: packSize.trim() === "" ? null : Number(packSize),
        supplierRef: supplierRef.trim(),
        // All of it is saved, so none of it may have changed meanwhile.
        ...(price
          ? { opened: openedWith(shared.opened, ["price", "unitCode", "packSize", "supplierRef"]) }
          : {}),
      },
      reactivityKeys: [purchasingKey],
    });
    setBusy(false);
    if (exit._tag === "Success") {
      toast.success(`Price for ${exit.value.partNo} saved`);
      onDone();
      return;
    }
    shared.refused();
    setError(describeExit(exit));
  };

  // A unit the list no longer has still shows, by its code alone.
  const unitOptions: ReadonlyArray<Pick<ReferenceCode, "code" | "description">> = units.some(
    (u) => u.code === unitCode,
  )
    ? units
    : [...units, { code: unitCode, description: "" }];

  return (
    <div className="grid min-w-0 gap-5">
      {!price && <PartPicker supplierCode={supplierCode} selected={part} onPick={pick} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={ids.price}>Price ({currency.currencyCode})</FieldLabel>
          <PriceInput
            twin={cadTwin(currency)}
            id={ids.price}
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => set({ amount: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.unit}>Per</FieldLabel>
          <Select value={unitCode} onValueChange={(unit) => set({ unitCode: unit })}>
            <SelectTrigger id={ids.unit} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {unitOptions.map((u) => (
                <SelectItem key={u.code} value={u.code}>
                  {u.description ? `${u.code} · ${u.description}` : u.code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.pack}>Pack size</FieldLabel>
          <Input
            id={ids.pack}
            inputMode="decimal"
            autoComplete="off"
            value={packSize}
            onChange={(e) => set({ packSize: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.ref}>Supplier ref</FieldLabel>
          <Input
            id={ids.ref}
            autoComplete="off"
            value={supplierRef}
            onChange={(e) => set({ supplierRef: e.target.value })}
          />
        </Field>
      </div>
      {shared.notice}
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" disabled={busy} onClick={submit}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save price
        </Button>
      </DialogFooter>
    </div>
  );
}
