import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode, DeliveryAddress, LineShipTo } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { customerAtom, deliveryAddressesAtom } from "@/rpc/customers";

const ACCOUNT = "account";
const SAME = "same";

const notAllowed = Atom.make(AsyncResult.initial<ReadonlyArray<DeliveryAddress>>());

/** The customer's addresses; undefined while they load and for staff who may not see them. */
export const useDeliveryAddresses = (customerCode: string) => {
  const allowed = useAccess().canCall("listDeliveryAddresses");
  const result = useAtomValue(
    allowed ? deliveryAddressesAtom(customerCode as CustomerCode) : notAllowed,
  );
  return AsyncResult.isSuccess(result) ? result.value : undefined;
};

/** "2 · ZZ depot" (its short name, if it has one), with its town when it has one. */
export const addressLabel = (address: DeliveryAddress) =>
  [`${address.number} · ${address.shortName || address.name || "Unnamed"}`, address.city]
    .filter(Boolean)
    .join(", ");

/** A line's own ship-to in a few words: "2 · ZZ depot", or the account's address. */
export const shipToLabel = (shipTo: LineShipTo) =>
  shipTo.deliveryAddressId === null
    ? "Account address"
    : `${shipTo.number} · ${shipTo.name || "Unnamed"}`;

/** Where an address is: its first street line and town, "" when neither is known. */
const streetAndTown = (address: {
  readonly addressLines: ReadonlyArray<string>;
  readonly city: string;
}) =>
  [address.addressLines.find((l) => l.trim() !== "")?.trim(), address.city.trim()]
    .filter(Boolean)
    .join(", ");

/** "2 · ZZ depot: 45 Dock Rd, Kelowna", for picking an address by where it is. */
const addressOption = (address: DeliveryAddress) => {
  const where = streetAndTown(address);
  return `${address.number} · ${address.shortName || address.name || "Unnamed"}${where ? `: ${where}` : ""}`;
};

interface AddressSelectProps {
  readonly customerCode: string;
  readonly id: string;
}

/** Where an order is delivered: one of the customer's addresses, or the account's own. */
export function DeliveryAddressSelect({
  value,
  onChange,
  ...props
}: AddressSelectProps & {
  readonly value: number | null;
  readonly onChange: (id: number | null) => void;
}) {
  return (
    <AddressSelect
      {...props}
      value={value}
      onChange={(id) => id !== undefined && onChange(id)}
      sameAsOrder={false}
    />
  );
}

/** Where one order line goes: with its order (undefined), or somewhere of its own. */
export function LineShipToSelect(
  props: AddressSelectProps & {
    readonly value: number | null | undefined;
    readonly onChange: (id: number | null | undefined) => void;
  },
) {
  return <AddressSelect {...props} sameAsOrder />;
}

function AddressSelect({
  customerCode,
  value,
  onChange,
  id,
  sameAsOrder,
}: AddressSelectProps & {
  readonly value: number | null | undefined;
  readonly onChange: (id: number | null | undefined) => void;
  /** Offers "Same as the order", which is undefined. */
  readonly sameAsOrder: boolean;
}) {
  const addresses = useDeliveryAddresses(customerCode);
  const customer = useAtomValue(customerAtom(customerCode as CustomerCode));
  const accountWhere = AsyncResult.isSuccess(customer) ? streetAndTown(customer.value) : "";
  const offered = (addresses ?? []).filter((a) => a.active || a.id === value);
  return (
    <Select
      value={value === undefined ? SAME : value === null ? ACCOUNT : String(value)}
      onValueChange={(v) => onChange(v === SAME ? undefined : v === ACCOUNT ? null : Number(v))}
      disabled={addresses === undefined}
    >
      <SelectTrigger id={id} className="w-full min-w-0 [&>span]:truncate">
        <SelectValue placeholder="Loading…" />
      </SelectTrigger>
      <SelectContent>
        {sameAsOrder && <SelectItem value={SAME}>Same as the order</SelectItem>}
        <SelectItem value={ACCOUNT}>
          Account address{accountWhere ? `: ${accountWhere}` : ""}
        </SelectItem>
        {offered.map((a) => (
          <SelectItem key={a.id} value={String(a.id)}>
            {addressOption(a)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
