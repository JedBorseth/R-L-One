import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type GeoPoint,
  type QuickStopKind,
  type SupplierAddress,
  TRIP_PICKUP_KIND_LABELS,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ChangeEvent, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useSavingDialog } from "@/components/confirm";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Refusal } from "@/components/refusal";
import { Input } from "@/components/ui/input";
import { RadioGroup } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { formatPlace } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { customerAtom, deliveryAddressesAtom } from "@/rpc/customers";
import { purchasingKey } from "@/rpc/purchasing";
import { supplierAddressesAtom, suppliersAtom } from "@/rpc/suppliers";
import { addPoPickupMutation, saveQuickStopMutation, tripsKey } from "@/rpc/trips";
import { RadioRow } from "./board-parts";
import type { PoPickupRequest, QuickStopRequest } from "./board-stops";
import { stopPlaced } from "./delivery-board-order";
import { PoLinePicker } from "./po-line-picker";

const DIALOG = "max-h-[90dvh] overflow-y-auto sm:max-w-lg";

export function QuickStopDialog({
  request,
  onClose,
}: {
  readonly request: QuickStopRequest | null;
  readonly onClose: () => void;
}) {
  return (
    <DialogFor on={request} onClose={onClose} className={DIALOG}>
      {(asked) => <QuickStopForm request={asked} onClose={onClose} />}
    </DialogFor>
  );
}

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
  const { run, busy, error, refuse } = useSave(saveQuickStopMutation, [tripsKey]);
  useSavingDialog(busy);
  const [kind, setKind] = useState<QuickStopKind>(stop?.kind === "dropoff" ? "dropoff" : "pickup");
  const [text, setText] = useState({
    description: stop?.description ?? "",
    address: stop?.address ?? "",
    contact: stop?.contact ?? "",
    phone: stop?.phone ?? "",
    pallets: String(stop?.pallets ?? ""),
    notes: stop?.notes ?? "",
  });
  const box = (name: keyof typeof text) => ({
    id: `quick-stop-${name}`,
    value: text[name],
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setText({ ...text, [name]: e.target.value }),
  });
  const [location, setLocation] = useState<GeoPoint | null>();
  const [source, setSource] = useState<Source>("typed");

  const fill = (f: Filled) => {
    setText({
      ...text,
      address: [f.name, f.address].filter((s) => s.trim() !== "").join("\n"),
      contact: f.contact || text.contact,
      phone: f.phone || text.phone,
    });
    setLocation(f.location);
  };

  const submit = async () => {
    const description = text.description.trim();
    const address = text.address.trim();
    if (!description) return refuse("Say what it is, such as 6 empty pallets");
    if (!address) return refuse("Give the address");
    const pallets = text.pallets.trim() === "" ? null : Number(text.pallets);
    if (pallets !== null && (!Number.isInteger(pallets) || pallets < 1 || pallets > 60))
      return refuse("Pallets: a whole number from 1 to 60, or leave it empty");
    const saved = await run({
      ...(stop ? { stopId: stop.stopId } : {}),
      kind,
      description,
      address,
      contact: text.contact.trim(),
      phone: text.phone.trim(),
      notes: text.notes.trim(),
      pallets,
      ...(location === undefined ? {} : { location }),
      ...stopPlaced(request.place),
    });
    if (!saved) return;
    toast.success(stop ? "Stop saved" : `Stop added to ${request.where}`);
    onClose();
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submits(submit)}>
      <DialogHead title={stop ? "Edit stop" : `Add a stop: ${request.where}`}>
        A pick-up or drop-off that is not an order, such as empty pallets or a sample. On a trip it
        is one of the driver's stops.
      </DialogHead>
      <RadioGroup
        value={kind}
        onValueChange={(v) => setKind(v as QuickStopKind)}
        aria-label="Kind of stop"
        className="flex gap-4"
      >
        {(["pickup", "dropoff"] as const).map((k) => (
          <RadioRow key={k} id={`quick-stop-${k}`} value={k} label={TRIP_PICKUP_KIND_LABELS[k]} />
        ))}
      </RadioGroup>
      <Labelled tight id="quick-stop-description" label="What">
        <Input
          {...box("description")}
          maxLength={200}
          autoFocus
          placeholder={kind === "pickup" ? "6 empty pallets" : "Sample to ZZ Co"}
        />
      </Labelled>
      <Labelled tight id="quick-stop-source" label="Fill the address from">
        <Choice
          value={source}
          onChange={setSource}
          options={[
            ["typed", "Nothing: type it in"],
            ["customer", "A customer's address"],
            ["supplier", "A supplier's address"],
          ]}
          id="quick-stop-source"
          className="w-full"
        />
        {source === "customer" && <CustomerAddressPicker onPick={fill} />}
        {source === "supplier" && <SupplierAddressPicker onPick={fill} />}
      </Labelled>
      <Labelled tight id="quick-stop-address" label="Address">
        <Textarea {...box("address")} maxLength={500} rows={3} />
      </Labelled>
      <div className="grid gap-3 sm:grid-cols-3">
        <Labelled tight id="quick-stop-contact" label="Ask for">
          <Input {...box("contact")} maxLength={100} />
        </Labelled>
        <Labelled tight id="quick-stop-phone" label="Phone">
          <Input {...box("phone")} type="tel" maxLength={40} />
        </Labelled>
        <Labelled tight id="quick-stop-pallets" label="Pallets">
          <Input {...box("pallets")} inputMode="numeric" />
        </Labelled>
      </div>
      <Labelled tight id="quick-stop-notes" label="Notes for the driver">
        <Textarea {...box("notes")} maxLength={500} rows={2} />
      </Labelled>
      <Refusal message={error} plain />
      <DialogButtons onCancel={onClose} save={stop ? "Save" : "Add stop"} disabled={busy} />
    </form>
  );
}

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
  return (
    <AddressChoice
      label="Customer address"
      own={{ ...customer, contact: "" }}
      others={addresses.map((a) => ({ ...a, contact: a.contactName, or: "" }))}
      onPick={onPick}
    />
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
  return (
    <AddressChoice
      label="Supplier address"
      own={{ ...supplier, contact: supplier.mainContactName ?? "" }}
      others={addresses.map((a) => ({
        ...a,
        phone: a.phone || supplier.phone,
        contact: "",
        or: `Address ${a.number}`,
      }))}
      onPick={onPick}
    />
  );
}

interface Address extends Omit<Filled, "address"> {
  readonly addressLines: ReadonlyArray<string>;
  readonly city: string;
  readonly region: string;
  readonly postcode: string;
  readonly country: string;
}

const MAIN = "main";

/** An account's own address, or one of its others; `or` is what one with no words is called. */
function AddressChoice({
  label,
  own,
  others,
  onPick,
}: {
  readonly label: string;
  readonly own: Address;
  readonly others: ReadonlyArray<Address & { readonly id: number; readonly or: string }>;
  readonly onPick: (filled: Filled) => void;
}) {
  const words = (...parts: ReadonlyArray<string | undefined>) => parts.filter(Boolean).join(", ");
  return (
    <Choice
      value={undefined}
      onChange={(value) => {
        const a = value === MAIN ? own : others.find((x) => String(x.id) === value);
        if (!a) return;
        const { contact, phone, location } = a;
        const lines = [...a.addressLines.filter((l) => l.trim() !== ""), ...formatPlace(a)];
        onPick({ name: a.name || own.name, address: lines.join("\n"), contact, phone, location });
      }}
      options={[
        [MAIN, `${own.name}: ${words(own.addressLines[0], own.city)}`],
        ...others.map(
          (a) => [String(a.id), words(a.name, a.addressLines[0], a.city) || a.or] as const,
        ),
      ]}
      placeholder="Pick the address"
      aria-label={label}
      className="w-full"
    />
  );
}

export function PoPickupDialog({
  request,
  onClose,
}: {
  readonly request: PoPickupRequest | null;
  readonly onClose: () => void;
}) {
  return (
    <DialogFor on={request} onClose={onClose} className={DIALOG}>
      {(asked) => <PoPickupForm request={asked} onClose={onClose} />}
    </DialogFor>
  );
}

function PoPickupForm({
  request,
  onClose,
}: {
  readonly request: PoPickupRequest;
  readonly onClose: () => void;
}) {
  const { run, busy, error, refuse } = useSave(addPoPickupMutation, [tripsKey, purchasingKey]);
  useSavingDialog(busy);
  const [by, setBy] = useState<"po" | "supplier">("po");
  const [poText, setPoText] = useState("");
  const [supplierCode, setSupplierCode] = useState("");
  const [picked, setPicked] = useState<ReadonlyArray<number>>([]);
  const [notes, setNotes] = useState("");
  const poNo = poText.trim();
  const filter =
    by === "po"
      ? /^\d+$/.test(poNo) && { poNo: Number(poNo) }
      : supplierCode !== "" && { supplierCode };

  const submit = async () => {
    if (picked.length === 0) return refuse("Tick the PO lines to pick up");
    const added = await run({
      poLineIds: picked,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      ...stopPlaced(request.place),
    });
    if (!added) return;
    toast.success(`PO pickup added to ${request.where}`);
    onClose();
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submits(submit)}>
      <DialogHead title={`Pick up a PO: ${request.where}`}>
        PO lines to fetch from the supplier, such as a sundry or board PO. On a trip they are
        collected and booked in as on a collection trip.
      </DialogHead>
      <RadioGroup
        value={by}
        onValueChange={(v) => {
          setBy(v as "po" | "supplier");
          setPicked([]);
        }}
        aria-label="Find the lines by"
        className="flex gap-4"
      >
        <RadioRow id="po-pickup-by-po" value="po" label="PO number" />
        <RadioRow id="po-pickup-by-supplier" value="supplier" label="Supplier" />
      </RadioGroup>
      {by === "po" ? (
        <Labelled tight id="po-pickup-po" label="PO number">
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
        </Labelled>
      ) : (
        <Labelled tight id="po-pickup-supplier" label="Supplier">
          <SupplierSelect
            id="po-pickup-supplier"
            value={supplierCode}
            onChange={(code) => {
              setSupplierCode(code);
              setPicked([]);
            }}
          />
        </Labelled>
      )}
      {filter && <PoLinePicker filter={filter} picked={picked} onChange={setPicked} />}
      <Labelled tight id="po-pickup-notes" label="Notes for the driver">
        <Textarea
          id="po-pickup-notes"
          value={notes}
          maxLength={500}
          rows={2}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Labelled>
      <Refusal message={error} plain />
      <DialogButtons
        onCancel={onClose}
        save="Add PO pickup"
        disabled={busy || picked.length === 0}
      />
    </form>
  );
}
