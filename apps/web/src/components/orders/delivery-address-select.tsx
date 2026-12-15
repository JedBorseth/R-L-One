import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode, DeliveryAddress } from "@rl-one/domain";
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
import { deliveryAddressesAtom } from "@/rpc/customers";

const ACCOUNT = "account";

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

/** Where an order is delivered: one of the customer's addresses, or the account's own. */
export function DeliveryAddressSelect({
  customerCode,
  value,
  onChange,
  id,
}: {
  readonly customerCode: string;
  readonly value: number | null;
  readonly onChange: (id: number | null) => void;
  readonly id: string;
}) {
  const addresses = useDeliveryAddresses(customerCode);
  const offered = (addresses ?? []).filter((a) => a.active || a.id === value);
  return (
    <Select
      value={value === null ? ACCOUNT : String(value)}
      onValueChange={(v) => onChange(v === ACCOUNT ? null : Number(v))}
      disabled={addresses === undefined}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder="Loading…" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ACCOUNT}>Account address</SelectItem>
        {offered.map((a) => (
          <SelectItem key={a.id} value={String(a.id)}>
            {addressLabel(a)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
