import { useDraggable } from "@dnd-kit/core";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoardStop,
  type CustomerCode,
  type DeliveryLane,
  type GeoPoint,
  type IsoDate,
  type PurchaseOrderBookLine,
  type QuickStopKind,
  type SupplierAddress,
  TRIP_PICKUP_KIND_LABELS,
  tripLabel,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowDownToLineIcon,
  ArrowUpFromLineIcon,
  CheckCircle2Icon,
  CircleIcon,
  ExternalLinkIcon,
  LockIcon,
  MapPinIcon,
  MoreHorizontalIcon,
  MoveIcon,
  PackageOpenIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import { WhenOpen } from "@/components/links";
import { grabCard } from "@/components/planning/sensors";
import { poTypeLabels } from "@/components/purchasing/po-meta";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Refusal } from "@/components/refusal";
import { pickupItemText, pickupQtyText } from "@/components/trips/trip-rows";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatPlace } from "@/lib/format";
import { cn } from "@/lib/utils";
import { customerAtom, deliveryAddressesAtom } from "@/rpc/customers";
import { purchasingKey } from "@/rpc/purchasing";
import { supplierAddressesAtom, suppliersAtom } from "@/rpc/suppliers";
import {
  addPoPickupMutation,
  deleteBoardStopMutation,
  saveQuickStopMutation,
  setBoardStopDoneMutation,
  tripsKey,
} from "@/rpc/trips";
import { RlOneClient } from "@/rpc-client";

/**
 * Stops on the delivery board that are not deliveries (Trello card 77; docs/transport.md,
 * "Board stops"): quick stops staff add by hand, and PO pickups made from purchase order
 * lines. Each is a card of its own look that drags like a delivery and, on a trip, is one of the
 * trip's stops.
 */

/** Where a stop is put: a lane, or a day and maybe one of its trips. */
export interface StopPlace {
  readonly lane: DeliveryLane;
  readonly date?: string;
  readonly tripNo?: number | null;
}

/** What the board drags for a stop. */
export interface StopDrag {
  readonly kind: "stop";
  readonly stop: BoardStop;
}

export const stopKey = (s: BoardStop) => `stop-${s.stopId}`;

/** On a trip that has left: it stays put. */
export const stopLocked = (s: BoardStop) => s.tripNo !== null && s.tripStatus !== "planned";

/** A quick stop ticked done, or a PO pickup whose lines are all collected. */
export const stopDone = (s: BoardStop) =>
  s.kind === "collect"
    ? s.lines.length > 0 && s.lines.every((l) => l.collected)
    : s.doneAt !== null;

/** What the stop is, in a few words: its description, or its supplier and PO numbers. */
export const stopTitle = (s: BoardStop) =>
  s.kind === "collect"
    ? `${s.supplierName ?? s.supplierCode ?? "Supplier"}: PO ${[...new Set(s.lines.map((l) => l.poNo))].join(", ")}`
    : s.description;

const placePayload = (place: StopPlace) => ({
  lane: place.lane,
  ...(place.lane === "day" && place.date
    ? { date: place.date as IsoDate, tripNo: place.tripNo ?? null }
    : {}),
});

function KindIcon({ stop, className }: { readonly stop: BoardStop; readonly className?: string }) {
  const Icon =
    stop.kind === "collect"
      ? PackageOpenIcon
      : stop.kind === "pickup"
        ? ArrowUpFromLineIcon
        : ArrowDownToLineIcon;
  return <Icon className={className} aria-hidden />;
}

/**
 * What a stop card shows: what it is (a chip in its own colour), where, who to ask for, and
 * for a PO pickup its lines. Done stops are struck through.
 */
export function StopBody({
  stop,
  className,
}: {
  readonly stop: BoardStop;
  readonly className?: string;
}) {
  const done = stopDone(stop);
  return (
    <span
      className={cn(
        "border-info/50 bg-info-soft/50 relative block overflow-hidden rounded-lg border border-dashed px-2.5 py-2 text-left",
        done && "opacity-70",
        className,
      )}
    >
      <span className="mb-1 flex flex-wrap items-center gap-1">
        <span className="bg-info text-white inline-flex items-center gap-1 rounded px-1.5 text-[10px] font-semibold tracking-wide uppercase">
          <KindIcon stop={stop} className="size-3" />
          {TRIP_PICKUP_KIND_LABELS[stop.kind]}
        </span>
        {done && (
          <span className="bg-success-soft text-success-ink rounded px-1.5 text-[10px] font-semibold uppercase">
            Done
          </span>
        )}
        {stop.pallets !== null && (
          <span className="text-muted-foreground text-[11px] tabular">{stop.pallets} plt</span>
        )}
        {stopLocked(stop) && (
          <LockIcon
            className="text-muted-foreground ml-auto size-3"
            aria-label="On a trip that has left"
          />
        )}
      </span>
      <span
        className={cn(
          "line-clamp-2 text-[13px] leading-snug font-semibold",
          done && "line-through",
        )}
      >
        {stop.kind === "collect" ? (stop.supplierName ?? stop.supplierCode) : stop.description}
      </span>
      {stop.kind === "collect" &&
        stop.lines.map((l) => (
          <span key={l.poLineId} className="block truncate text-[11.5px]">
            <span className="font-mono font-semibold">
              PO {l.poNo}/{l.lineNo}
            </span>
            <span className="text-muted-foreground">
              {" "}
              · {poTypeLabels[l.poType]} · {l.partNo ? `${pickupItemText(l)} ` : ""}
              {l.description}
            </span>
            {l.collected && <span className="text-success-ink"> · collected</span>}
          </span>
        ))}
      {stop.address && (
        <span className="text-muted-foreground mt-0.5 flex items-start gap-1 text-[11px]">
          <MapPinIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
          <span className="line-clamp-2">{stop.address.replace(/\s*\n\s*/g, ", ")}</span>
        </span>
      )}
      {(stop.contact || stop.phone) && (
        <span className="text-muted-foreground block truncate text-[11px]">
          {[stop.contact, stop.phone].filter(Boolean).join(" · ")}
        </span>
      )}
      {stop.notes && (
        <span className="text-muted-foreground block truncate text-[11px] italic">
          {stop.notes}
        </span>
      )}
    </span>
  );
}

/** A stop on the board: drags like a delivery, with its own ⋯ menu. */
export function StopCard({
  stop,
  canEdit,
  onEdit,
  onMove,
  target,
}: {
  readonly stop: BoardStop;
  readonly canEdit: boolean;
  readonly onEdit: (stop: BoardStop) => void;
  readonly onMove: (stop: BoardStop) => void;
  /** The board's drop target for putting a card in front of this one (Trello card 75). */
  readonly target?: ReactNode;
}) {
  const fixed = stopLocked(stop);
  const drag = useDraggable({
    id: `stop:${stop.stopId}`,
    data: { kind: "stop", stop } satisfies StopDrag,
    disabled: !canEdit || fixed,
  });
  const remove = useAtomSet(deleteBoardStopMutation, { mode: "promiseExit" });
  const setDone = useAtomSet(setBoardStopDoneMutation, { mode: "promiseExit" });
  const title = stopTitle(stop);
  const quick = stop.kind !== "collect";
  return (
    <div className="group/card relative" data-board-stop={stop.stopId}>
      {target}
      <button
        type="button"
        ref={drag.setNodeRef}
        {...drag.listeners}
        {...drag.attributes}
        aria-label={`${TRIP_PICKUP_KIND_LABELS[stop.kind]}: ${title}`}
        className={cn(
          "focus-visible:ring-ring/50 block w-full rounded-lg text-left outline-none focus-visible:ring-[3px]",
          canEdit && !fixed && grabCard,
          drag.isDragging && "opacity-35",
        )}
      >
        <StopBody stop={stop} className="hover:border-info transition-[border-color]" />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Actions: ${TRIP_PICKUP_KIND_LABELS[stop.kind].toLowerCase()} ${title}`}
            className="bg-card text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 data-[state=open]:opacity-100 absolute top-0.5 right-0.5 inline-flex size-5 items-center justify-center rounded opacity-0 shadow-sm outline-none group-hover/card:opacity-100 focus-visible:opacity-100 focus-visible:ring-[3px]"
          >
            <MoreHorizontalIcon className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {stop.kind === "collect" &&
            [...new Set(stop.lines.map((l) => l.poNo))].map((poNo) => (
              <WhenOpen key={poNo} to="/purchasing/$poNo">
                <DropdownMenuItem asChild>
                  <Link to="/purchasing/$poNo" params={{ poNo: String(poNo) }}>
                    <ExternalLinkIcon />
                    Open PO {poNo}
                  </Link>
                </DropdownMenuItem>
              </WhenOpen>
            ))}
          {stop.tripNo !== null && stop.plannedOn && (
            <DropdownMenuItem asChild>
              <Link to="/trips" search={{ date: stop.plannedOn, trip: stop.tripNo }}>
                <ExternalLinkIcon />
                Open {tripLabel(stop.tripNo)}
              </Link>
            </DropdownMenuItem>
          )}
          {canEdit && (
            <>
              {quick && (
                <DropdownMenuItem onSelect={() => onEdit(stop)}>
                  <PencilIcon />
                  Edit…
                </DropdownMenuItem>
              )}
              <DropdownMenuItem disabled={fixed} onSelect={() => onMove(stop)}>
                <MoveIcon />
                Move to…
              </DropdownMenuItem>
              {quick && (
                <DropdownMenuItem
                  onSelect={() =>
                    void setDone({
                      payload: { stopId: stop.stopId, done: stop.doneAt === null },
                      reactivityKeys: [tripsKey],
                    }).then((exit) => {
                      if (!Exit.isSuccess(exit))
                        toast.error(describeExit(exit) ?? "Could not change it");
                    })
                  }
                >
                  {stop.doneAt === null ? <CheckCircle2Icon /> : <CircleIcon />}
                  {stop.doneAt === null ? "Mark done" : "Not done"}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                disabled={fixed}
                onSelect={() =>
                  void remove({
                    payload: { stopId: stop.stopId },
                    reactivityKeys: [tripsKey, purchasingKey],
                  }).then((exit) => {
                    if (Exit.isSuccess(exit)) toast.success("Stop deleted");
                    else toast.error(describeExit(exit) ?? "Could not delete the stop");
                  })
                }
              >
                <Trash2Icon />
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/**
 * "Add stop" beside "Add a note": a quick pick-up or drop-off, or PO lines to pick up (for
 * staff who can see purchase orders).
 */
export function AddStopButton({
  where,
  onQuick,
  onPo,
}: {
  /** For the accessible name: "Hold", "Mon 12/21/26", "RT-104". */
  readonly where: string;
  readonly onQuick: () => void;
  readonly onPo: () => void;
}) {
  const seesPos = useAccess().canCall("listPurchaseOrderLines");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Add stop: ${where}`}
          className="text-muted-foreground h-7 justify-start px-2 text-xs"
        >
          <PlusIcon />
          Add stop
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuItem onSelect={onQuick}>
          <ArrowUpFromLineIcon />
          Pick up or drop off…
        </DropdownMenuItem>
        {seesPos && (
          <DropdownMenuItem onSelect={onPo}>
            <PackageOpenIcon />
            Pick up a PO…
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The quick stop dialog asks about: one to change, or a new one at `place`. */
export interface QuickStopRequest {
  readonly stop: BoardStop | null;
  readonly place: StopPlace;
  /** Where it goes, in words: "Hold", "Mon 12/21/26, RT-104". */
  readonly where: string;
}

export function QuickStopDialog({
  request,
  onClose,
}: {
  readonly request: QuickStopRequest | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {request && (
          <QuickStopForm
            key={request.stop?.stopId ?? `${request.where}`}
            request={request}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Text an address fills the stop's address with: its lines, then town and post code. */
const addressText = (a: {
  readonly addressLines: ReadonlyArray<string>;
  readonly city: string;
  readonly region: string;
  readonly postcode: string;
  readonly country: string;
}) => [...a.addressLines.filter((l) => l.trim() !== ""), ...formatPlace(a)].join("\n");

/** A picked address, to fill the form with. */
interface Filled {
  readonly name: string;
  readonly address: string;
  readonly contact: string;
  readonly phone: string;
  readonly location: GeoPoint | null;
}

type Source = "typed" | "customer" | "supplier";

function QuickStopForm({
  request,
  onClose,
}: {
  readonly request: QuickStopRequest;
  readonly onClose: () => void;
}) {
  const { stop } = request;
  const save = useAtomSet(saveQuickStopMutation, { mode: "promiseExit" });
  const [kind, setKind] = useState<QuickStopKind>(stop?.kind === "dropoff" ? "dropoff" : "pickup");
  const [description, setDescription] = useState(stop?.description ?? "");
  const [address, setAddress] = useState(stop?.address ?? "");
  const [contact, setContact] = useState(stop?.contact ?? "");
  const [phone, setPhone] = useState(stop?.phone ?? "");
  const [pallets, setPallets] = useState(stop?.pallets == null ? "" : String(stop.pallets));
  const [notes, setNotes] = useState(stop?.notes ?? "");
  const [location, setLocation] = useState<GeoPoint | null | undefined>(undefined);
  const [source, setSource] = useState<Source>("typed");
  const [saving, setSaving] = useState(false);
  useSavingDialog(saving);
  const [error, setError] = useState<string | null>(null);

  const fill = (f: Filled) => {
    setAddress([f.name, f.address].filter((s) => s.trim() !== "").join("\n"));
    if (f.contact) setContact(f.contact);
    if (f.phone) setPhone(f.phone);
    setLocation(f.location);
  };

  const submit = async () => {
    if (!description.trim()) return setError("Say what it is, such as 6 empty pallets");
    if (!address.trim()) return setError("Give the address");
    const count = pallets.trim() === "" ? null : Number(pallets);
    if (count !== null && (!Number.isInteger(count) || count < 1 || count > 60))
      return setError("Pallets: a whole number from 1 to 60, or leave it empty");
    setError(null);
    setSaving(true);
    const exit = await save({
      payload: {
        ...(stop ? { stopId: stop.stopId } : {}),
        kind,
        description: description.trim(),
        address: address.trim(),
        contact: contact.trim(),
        phone: phone.trim(),
        notes: notes.trim(),
        pallets: count,
        ...(location === undefined ? {} : { location }),
        ...placePayload(request.place),
      },
      reactivityKeys: [tripsKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(stop ? "Stop saved" : `Stop added to ${request.where}`);
      onClose();
    } else setError(describeExit(exit) ?? "Could not save the stop");
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{stop ? "Edit stop" : `Add a stop: ${request.where}`}</DialogTitle>
        <DialogDescription>
          A pick-up or drop-off that is not an order, such as empty pallets or a sample. On a trip
          it is one of the driver's stops.
        </DialogDescription>
      </DialogHeader>
      <RadioGroup
        value={kind}
        onValueChange={(v) => setKind(v as QuickStopKind)}
        aria-label="Kind of stop"
        className="flex gap-4"
      >
        {(["pickup", "dropoff"] as const).map((k) => (
          <div key={k} className="flex items-center gap-2 text-sm">
            <RadioGroupItem id={`quick-stop-${k}`} value={k} />
            <Label htmlFor={`quick-stop-${k}`} className="font-normal">
              {TRIP_PICKUP_KIND_LABELS[k]}
            </Label>
          </div>
        ))}
      </RadioGroup>
      <div className="grid gap-1.5">
        <Label htmlFor="quick-stop-description">What</Label>
        <Input
          id="quick-stop-description"
          value={description}
          maxLength={200}
          autoFocus
          placeholder={kind === "pickup" ? "6 empty pallets" : "Sample to ZZ Co"}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="quick-stop-source">Fill the address from</Label>
        <Select value={source} onValueChange={(v) => setSource(v as Source)}>
          <SelectTrigger id="quick-stop-source" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="typed">Nothing: type it in</SelectItem>
            <SelectItem value="customer">A customer's address</SelectItem>
            <SelectItem value="supplier">A supplier's address</SelectItem>
          </SelectContent>
        </Select>
        {source === "customer" && <CustomerAddressPicker onPick={fill} />}
        {source === "supplier" && <SupplierAddressPicker onPick={fill} />}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="quick-stop-address">Address</Label>
        <Textarea
          id="quick-stop-address"
          value={address}
          maxLength={500}
          rows={3}
          onChange={(e) => setAddress(e.target.value)}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label htmlFor="quick-stop-contact">Ask for</Label>
          <Input
            id="quick-stop-contact"
            value={contact}
            maxLength={100}
            onChange={(e) => setContact(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="quick-stop-phone">Phone</Label>
          <Input
            id="quick-stop-phone"
            type="tel"
            value={phone}
            maxLength={40}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="quick-stop-pallets">Pallets</Label>
          <Input
            id="quick-stop-pallets"
            inputMode="numeric"
            value={pallets}
            onChange={(e) => setPallets(e.target.value)}
          />
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="quick-stop-notes">Notes for the driver</Label>
        <Textarea
          id="quick-stop-notes"
          value={notes}
          maxLength={500}
          rows={2}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <Refusal message={error} plain />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {stop ? "Save" : "Add stop"}
        </Button>
      </DialogFooter>
    </form>
  );
}

const MAIN = "main";

/** A customer, then its account address or one of its delivery addresses. */
function CustomerAddressPicker({ onPick }: { readonly onPick: (filled: Filled) => void }) {
  const [code, setCode] = useState<string | null>(null);
  return (
    <div className="grid gap-2">
      <CustomerPicker
        value={code}
        onChange={setCode}
        allowNone={false}
        placeholder="Pick a customer"
      />
      {code && <CustomerAddresses key={code} code={code as CustomerCode} onPick={onPick} />}
    </div>
  );
}

function CustomerAddresses({
  code,
  onPick,
}: {
  readonly code: CustomerCode;
  readonly onPick: (filled: Filled) => void;
}) {
  const customer = AsyncResult.getOrElse(useAtomValue(customerAtom(code)), () => null);
  const addresses = AsyncResult.getOrElse(useAtomValue(deliveryAddressesAtom(code)), () => []);
  if (!customer) return null;
  const choose = (value: string) => {
    if (value === MAIN)
      return onPick({
        name: customer.name,
        address: addressText(customer),
        contact: "",
        phone: customer.phone,
        location: customer.location,
      });
    const a = addresses.find((x) => String(x.id) === value);
    if (a)
      onPick({
        name: a.name || customer.name,
        address: addressText(a),
        contact: a.contactName,
        phone: a.phone,
        location: a.location,
      });
  };
  return (
    <Select onValueChange={choose}>
      <SelectTrigger aria-label="Customer address" className="w-full">
        <SelectValue placeholder="Pick the address" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={MAIN}>
          {customer.name}: {[customer.addressLines[0], customer.city].filter(Boolean).join(", ")}
        </SelectItem>
        {addresses.map((a) => (
          <SelectItem key={a.id} value={String(a.id)}>
            {[a.name, a.addressLines[0], a.city].filter(Boolean).join(", ")}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A supplier, then its own address or one of its order / collection addresses. */
function SupplierAddressPicker({ onPick }: { readonly onPick: (filled: Filled) => void }) {
  const [code, setCode] = useState("");
  return (
    <div className="grid gap-2">
      <SupplierSelect value={code} onChange={setCode} label="Supplier" />
      {code && <SupplierAddresses key={code} code={code} onPick={onPick} />}
    </div>
  );
}

function SupplierAddresses({
  code,
  onPick,
}: {
  readonly code: string;
  readonly onPick: (filled: Filled) => void;
}) {
  const supplier = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).find(
    (s) => s.code === code,
  );
  const addresses = AsyncResult.getOrElse(
    useAtomValue(supplierAddressesAtom(code)),
    () => [] as ReadonlyArray<SupplierAddress>,
  ).filter((a) => a.active);
  if (!supplier) return null;
  const choose = (value: string) => {
    if (value === MAIN)
      return onPick({
        name: supplier.name,
        address: addressText(supplier),
        contact: supplier.mainContactName ?? "",
        phone: supplier.phone,
        location: supplier.location,
      });
    const a = addresses.find((x) => String(x.id) === value);
    if (a)
      onPick({
        name: a.name || supplier.name,
        address: addressText(a),
        contact: "",
        phone: a.phone || supplier.phone,
        location: a.location,
      });
  };
  return (
    <Select onValueChange={choose}>
      <SelectTrigger aria-label="Supplier address" className="w-full">
        <SelectValue placeholder="Pick the address" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={MAIN}>
          {supplier.name}: {[supplier.addressLines[0], supplier.city].filter(Boolean).join(", ")}
        </SelectItem>
        {addresses.map((a) => (
          <SelectItem key={a.id} value={String(a.id)}>
            {[a.name, a.addressLines[0], a.city].filter(Boolean).join(", ") ||
              `Address ${a.number}`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The PO pickup dialog asks which PO lines to put at `place`. */
export interface PoPickupRequest {
  readonly place: StopPlace;
  readonly where: string;
}

export function PoPickupDialog({
  request,
  onClose,
}: {
  readonly request: PoPickupRequest | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {request && <PoPickupForm key={request.where} request={request} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function PoPickupForm({
  request,
  onClose,
}: {
  readonly request: PoPickupRequest;
  readonly onClose: () => void;
}) {
  const add = useAtomSet(addPoPickupMutation, { mode: "promiseExit" });
  const [by, setBy] = useState<"po" | "supplier">("po");
  const [poText, setPoText] = useState("");
  const [supplierCode, setSupplierCode] = useState("");
  const [picked, setPicked] = useState<ReadonlyArray<number>>([]);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  useSavingDialog(saving);
  const [error, setError] = useState<string | null>(null);
  const poNo = /^\d+$/.test(poText.trim()) ? Number(poText.trim()) : null;

  const submit = async () => {
    if (picked.length === 0) return setError("Tick the PO lines to pick up");
    setError(null);
    setSaving(true);
    const exit = await add({
      payload: {
        poLineIds: picked,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        ...placePayload(request.place),
      },
      reactivityKeys: [tripsKey, purchasingKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`PO pickup added to ${request.where}`);
      onClose();
    } else setError(describeExit(exit) ?? "Could not add the PO pickup");
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Pick up a PO: {request.where}</DialogTitle>
        <DialogDescription>
          PO lines to fetch from the supplier, such as a sundry or board PO. On a trip they are
          collected and booked in as on a collection trip.
        </DialogDescription>
      </DialogHeader>
      <RadioGroup
        value={by}
        onValueChange={(v) => {
          setBy(v as "po" | "supplier");
          setPicked([]);
        }}
        aria-label="Find the lines by"
        className="flex gap-4"
      >
        <div className="flex items-center gap-2 text-sm">
          <RadioGroupItem id="po-pickup-by-po" value="po" />
          <Label htmlFor="po-pickup-by-po" className="font-normal">
            PO number
          </Label>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <RadioGroupItem id="po-pickup-by-supplier" value="supplier" />
          <Label htmlFor="po-pickup-by-supplier" className="font-normal">
            Supplier
          </Label>
        </div>
      </RadioGroup>
      {by === "po" ? (
        <div className="grid gap-1.5">
          <Label htmlFor="po-pickup-po">PO number</Label>
          <Input
            reads="text"
            id="po-pickup-po"
            inputMode="numeric"
            value={poText}
            autoFocus
            onChange={(e) => {
              setPoText(e.target.value);
              setPicked([]);
            }}
          />
        </div>
      ) : (
        <div className="grid gap-1.5">
          <Label htmlFor="po-pickup-supplier">Supplier</Label>
          <SupplierSelect
            id="po-pickup-supplier"
            value={supplierCode}
            onChange={(code) => {
              setSupplierCode(code);
              setPicked([]);
            }}
          />
        </div>
      )}
      {by === "po" && poNo !== null && (
        <PoLinePicker filter={{ poNo }} picked={picked} onChange={setPicked} />
      )}
      {by === "supplier" && supplierCode !== "" && (
        <PoLinePicker filter={{ supplierCode }} picked={picked} onChange={setPicked} />
      )}
      <div className="grid gap-1.5">
        <Label htmlFor="po-pickup-notes">Notes for the driver</Label>
        <Textarea
          id="po-pickup-notes"
          value={notes}
          maxLength={500}
          rows={2}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <Refusal message={error} plain />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || picked.length === 0}>
          Add PO pickup
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Open PO lines with something left to collect (what the collection schedule lists), of one
 * PO or one supplier, to tick.
 */
function PoLinePicker({
  filter,
  picked,
  onChange,
}: {
  readonly filter: { readonly poNo: number } | { readonly supplierCode: string };
  readonly picked: ReadonlyArray<number>;
  readonly onChange: (ids: ReadonlyArray<number>) => void;
}) {
  const result = useAtomValue(
    RlOneClient.query(
      "listPurchaseOrderLines",
      { ...filter, outstandingOnly: true, limit: 300 },
      { reactivityKeys: [purchasingKey] },
    ),
  );
  if (!AsyncResult.isSuccess(result))
    return <p className="text-muted-foreground text-sm">Loading the PO lines…</p>;
  const lines = result.value.filter((l) => l.toCollectQty > 0);
  const away = (l: PurchaseOrderBookLine) =>
    l.collectionTripNo !== null && !l.collectionTripCollected;
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1 text-sm font-medium">What to pick up</legend>
      {lines.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing on it is waiting to be collected.</p>
      ) : (
        <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
          {lines.map((l) => (
            <li key={l.id}>
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside */}
              <label className="flex items-start gap-3 p-2 text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={picked.includes(l.id)}
                  aria-label={`Pick up PO ${l.poNo}/${l.lineNo}`}
                  onCheckedChange={(checked) =>
                    onChange(
                      checked === true ? [...picked, l.id] : picked.filter((id) => id !== l.id),
                    )
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="font-medium">
                    PO {l.poNo}/{l.lineNo}
                  </span>{" "}
                  <span className="text-muted-foreground">
                    {poTypeLabels[l.poType]} · {l.supplierName}
                  </span>
                  <span className="block">
                    {l.partNo && (
                      <span className="font-mono text-[0.93em]">{pickupItemText(l)} </span>
                    )}
                    <span className="text-muted-foreground">{l.description}</span>
                  </span>
                  <span className="text-muted-foreground block text-xs">
                    {pickupQtyText(l.toCollectQty, l)} to collect
                    {l.pallets !== null && ` · ${l.pallets} pallet${l.pallets === 1 ? "" : "s"}`}
                    {l.dueOn && ` · due ${formatDate(l.dueOn)}`}
                    {away(l) && ` · on ${tripLabel(l.collectionTripNo!)}: moves here`}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
