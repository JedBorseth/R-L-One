import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CollectionTrip,
  type TripCollection,
  type TripStatus,
  tripLabel,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowDownIcon, ArrowUpIcon, LayersIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DialogHead } from "@/components/dialog-parts";
import { CustomerLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { describeExit } from "@/lib/errors";
import { date, formatNumber, formatPlace, qty } from "@/lib/format";
import { countWord } from "@/lib/units";
import { cn } from "@/lib/utils";
import { collectionKeys, setTripCollectionsMutation } from "@/rpc/collection-trips";
import { palletTypesAtom } from "@/rpc/specs";

/**
 * Collection trips (OrderlineBOX PCKm031; docs/transport.md, "Collection trips"): a trip on
 * one of our trucks that fetches purchase order lines from suppliers.
 */

export const areaText = (ft2: number | null) =>
  ft2 === null ? "—" : `${formatNumber(Math.round(ft2))} ft²`;

/** A new collection trip, or one to change. */
export type CollectionTripTarget =
  | { readonly kind: "new"; readonly date: string }
  | { readonly kind: "edit"; readonly trip: CollectionTrip };

/** The trip's status as the delivery trips show theirs. */
export function CollectionTripStatus({ status }: { readonly status: TripStatus }) {
  return <StatusBadge status={status} kind="trip" />;
}

const lineName = (c: TripCollection) => `PO ${c.poNo}/${c.lineNo}`;

type CollectionChange = {
  readonly poLineId: number;
  readonly quantity?: number | null;
  readonly pallets?: number | null;
  readonly palletTypes?: ReadonlyArray<{ palletTypeCode: string; pallets: number }> | null;
};

/** The pallet types a line goes on (OrderlineBOX PCKm031p): how many of each. */
function PalletTypesDialog({
  collection,
  onOpenChange,
  onSave,
}: {
  readonly collection: TripCollection | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (
    palletTypes: ReadonlyArray<{ palletTypeCode: string; pallets: number }> | null,
  ) => Promise<boolean>;
}) {
  const types = AsyncResult.getOrElse(useAtomValue(palletTypesAtom), () => []).filter(
    (t) => t.active || collection?.palletTypes.some((p) => p.palletTypeCode === t.code),
  );
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [lineId, setLineId] = useState<number | null>(null);
  if (collection && lineId !== collection.poLineId) {
    setLineId(collection.poLineId);
    setCounts(
      Object.fromEntries(collection.palletTypes.map((t) => [t.palletTypeCode, String(t.pallets)])),
    );
  }
  const entries = Object.entries(counts)
    .map(([palletTypeCode, v]) => ({ palletTypeCode, pallets: Number(v) }))
    .filter((e) => e.pallets > 0);
  const valid = entries.every((e) => Number.isInteger(e.pallets) && e.pallets <= 60);
  const total = entries.reduce((n, e) => n + e.pallets, 0);
  return (
    <Dialog
      open={collection !== null}
      onOpenChange={(open) => {
        if (!open) setLineId(null);
        onOpenChange(open);
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHead title={<>Pallets for {collection ? lineName(collection) : ""}</>}>
          How many of each pallet type the line goes on. The line's pallets are their total.
        </DialogHead>
        {types.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            There are no pallet types yet. Add them on Setup &gt; Codes.
          </p>
        ) : (
          <div className="grid gap-2">
            {types.map((t) => (
              <div key={t.code} className="flex items-center justify-between gap-3 text-sm">
                <span>
                  <span className="font-mono">{t.code}</span>
                  {t.description && (
                    <span className="text-muted-foreground"> · {t.description}</span>
                  )}
                </span>
                <Input
                  type="number"
                  min={0}
                  max={60}
                  className="h-8 w-20"
                  aria-label={`${t.code} pallets`}
                  value={counts[t.code] ?? ""}
                  onChange={(e) => setCounts({ ...counts, [t.code]: e.target.value })}
                />
              </div>
            ))}
            <p className="text-muted-foreground text-sm" data-testid="pallet-types-total">
              {total} pallet{total === 1 ? "" : "s"} in all
            </p>
          </div>
        )}
        <DialogFooter>
          {collection && collection.palletTypes.length > 0 && (
            <Button
              variant="ghost"
              onClick={async () => {
                if (await onSave(null)) onOpenChange(false);
              }}
            >
              Clear types
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!valid || entries.length === 0 || total > 60}
            onClick={async () => {
              if (await onSave(entries)) onOpenChange(false);
            }}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What the trip collects of a line, and what it did collect once it has. */
function tripQtyText(c: TripCollection) {
  const of = c.tripQty < c.quantity ? ` of ${qty(c.quantity)}` : "";
  return c.collectedQty === null
    ? `${qty(c.tripQty)}${of} ${countWord(c.unitCode)}`
    : `${qty(c.collectedQty)}${of} ${countWord(c.unitCode)} collected`;
}

const palletTypesText = (c: TripCollection) =>
  c.palletTypes.map((t) => `${t.pallets} × ${t.palletTypeCode}`).join(", ");

/**
 * The trip's collections in order, grouped as the truck calls at each supplier. A planned
 * trip's lines can be reordered, given a quantity to collect, pallets or pallet types by
 * hand, or taken off.
 */
export function CollectionList({
  trip,
  editable,
}: {
  readonly trip: CollectionTrip;
  readonly editable: boolean;
}) {
  const setCollections = useAtomSet(setTripCollectionsMutation, { mode: "promiseExit" });
  const [typing, setTyping] = useState<TripCollection | null>(null);
  const label = tripLabel(trip.tripNo);
  const save = async (collections: ReadonlyArray<CollectionChange>) => {
    const exit = await setCollections({
      payload: { tripNo: trip.tripNo, collections },
      reactivityKeys: collectionKeys,
    });
    if (Exit.isFailure(exit)) toast.error(describeExit(exit) ?? "Could not change the trip");
    return Exit.isSuccess(exit);
  };
  const keep = (c: TripCollection): CollectionChange => ({ poLineId: c.poLineId });
  /** Save one line's change, keeping the others as they are. */
  const change = (c: TripCollection, values: Omit<CollectionChange, "poLineId">) =>
    save(
      trip.collections.map((o) =>
        o.poLineId === c.poLineId ? { poLineId: o.poLineId, ...values } : keep(o),
      ),
    );
  const move = (from: number, to: number) => {
    const next = trip.collections.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    void save(next.map(keep));
  };

  if (trip.collections.length === 0)
    return (
      <p className="text-muted-foreground text-sm">
        Nothing to collect yet. Put PO lines on it from the collection schedule.
      </p>
    );
  return (
    <>
      <PalletTypesDialog
        collection={typing}
        onOpenChange={(open) => {
          if (!open) setTyping(null);
        }}
        onSave={(palletTypes) =>
          typing ? change(typing, { palletTypes }) : Promise.resolve(false)
        }
      />
      <ol className="divide-y" aria-label={`Collections on ${label}`}>
        {trip.collections.map((c, i) => {
          const place = formatPlace(c.collectFrom)[0] ?? "";
          const newSupplier = i === 0 || trip.collections[i - 1]!.supplierCode !== c.supplierCode;
          return (
            <li key={c.poLineId} className="flex flex-wrap items-start gap-3 py-2">
              <span className="bg-muted flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium">
                {c.seq}
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={cn("truncate", newSupplier ? "font-medium" : "text-muted-foreground")}
                >
                  <SupplierLink code={c.supplierCode}>{c.supplierName}</SupplierLink>
                  {place && <span className="text-muted-foreground font-normal"> · {place}</span>}
                </p>
                <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <PurchaseOrderLink poNo={c.poNo}>{lineName(c)}</PurchaseOrderLink>
                  <span>
                    {c.partNo ? <span className="font-mono">{c.partNo} </span> : null}
                    {c.description}
                  </span>
                  {!editable && <span className="tabular">{tripQtyText(c)}</span>}
                  {c.dueOn && <span>due {date(c.dueOn)}</span>}
                  {c.customerCode && (
                    <span>
                      for <CustomerLink code={c.customerCode}>{c.customerName}</CustomerLink>
                    </span>
                  )}
                  {c.outstandingQty === 0 && <span>received</span>}
                  {c.otherTripNos.length > 0 && (
                    <span>also on {c.otherTripNos.map((n) => tripLabel(n)).join(", ")}</span>
                  )}
                  {c.palletTypes.length > 0 && <span>{palletTypesText(c)}</span>}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {editable ? (
                  <>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      className="h-8 w-24"
                      aria-label={`Quantity to collect for ${lineName(c)}`}
                      title={`${countWord(c.unitCode)} to collect; leave empty for all that is left`}
                      placeholder={qty(c.tripQty)}
                      defaultValue={c.tripQtySet ? c.tripQty : ""}
                      key={`${c.poLineId}-q-${c.tripQtySet}-${c.tripQty}`}
                      onBlur={(e) => {
                        const raw = e.currentTarget.value.trim();
                        if (raw === "") {
                          if (c.tripQtySet) void change(c, { quantity: null });
                          return;
                        }
                        const quantity = Number(raw);
                        if (!(quantity > 0) || (c.tripQtySet && quantity === c.tripQty)) return;
                        void change(c, { quantity });
                      }}
                    />
                    <span className="text-muted-foreground text-xs">{countWord(c.unitCode)}</span>
                    <Input
                      type="number"
                      min={1}
                      max={60}
                      className="h-8 w-16"
                      aria-label={`Pallets for ${lineName(c)}`}
                      defaultValue={c.pallets}
                      key={`${c.poLineId}-${c.pallets}`}
                      onBlur={(e) => {
                        const pallets = Number(e.currentTarget.value);
                        if (!Number.isInteger(pallets) || pallets < 1 || pallets > 60) return;
                        if (pallets === c.pallets) return;
                        void change(c, { pallets });
                      }}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={`Pallet types for ${lineName(c)}`}
                      onClick={() => setTyping(c)}
                    >
                      <LayersIcon />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={`Move ${lineName(c)} up`}
                      disabled={i === 0}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={`Move ${lineName(c)} down`}
                      disabled={i === trip.collections.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowDownIcon />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={`Take ${lineName(c)} off ${label}`}
                      onClick={() =>
                        void save(trip.collections.filter((_, j) => j !== i).map(keep))
                      }
                    >
                      <XIcon />
                    </Button>
                  </>
                ) : (
                  <span className="tabular text-sm">
                    {c.pallets} pallet{c.pallets === 1 ? "" : "s"}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
