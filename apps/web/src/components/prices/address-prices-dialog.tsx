import { useAtomValue } from "@effect/atom-react";
import type { CustomerPrice, DeliveryAddress } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TagIcon } from "lucide-react";
import { useState } from "react";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { customerPricesAtom } from "@/rpc/customer-prices";
import { CustomerPriceTable } from "./customer-price-table";
import { EditPricesFormBody } from "./edit-prices-dialog";

const LIMIT = 200;

/**
 * "Prices" on a delivery address: the deliver-to prices of the address, each editable, and a
 * new one for any part the customer has a default price list for.
 */
export function AddressPricesButton({ address }: { readonly address: DeliveryAddress }) {
  const [open, setOpen] = useState(false);
  const label = `#${address.number} ${address.name || "Unnamed address"}`;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground -my-1 h-7"
          aria-label={`Deliver-to prices for address ${address.number}`}
        >
          <TagIcon />
          Prices
        </Button>
      </DialogTrigger>
      <DialogContent className="gap-0 p-0 sm:max-w-[860px]">
        {open && <AddressPricesBody address={address} label={label} />}
      </DialogContent>
    </Dialog>
  );
}

function AddressPricesBody({
  address,
  label,
}: {
  readonly address: DeliveryAddress;
  readonly label: string;
}) {
  const [adding, setAdding] = useState<CustomerPrice | null>(null);
  const deliverTo = customerPricesAtom({
    deliveryAddressId: address.id,
    includeInactive: true,
    limit: LIMIT,
  });
  const lists = useAtomValue(deliverTo);
  const defaults = AsyncResult.getOrElse(
    useAtomValue(customerPricesAtom({ customerCode: address.customerCode, limit: LIMIT })),
    () => [],
  ).filter((p) => p.deliveryAddressId === null);
  const priced = new Set(
    AsyncResult.getOrElse(lists, () => []).map((p) => `${p.partId}:${p.customerPartNo}`),
  );
  const addable = defaults.filter((p) => !priced.has(`${p.partId}:${p.customerPartNo}`));

  if (adding) {
    return (
      <EditPricesFormBody
        price={adding}
        deliverTo={{ addressId: address.id, addressLabel: label }}
        onDone={() => setAdding(null)}
      />
    );
  }

  return (
    <>
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Deliver-to prices for {label}</DialogTitle>
        <DialogDescription>
          Orders delivered to this address take their price from these lists before the customer's
          default prices.
        </DialogDescription>
      </DialogHeader>
      <div className="grid max-h-[70vh] gap-5 overflow-y-auto px-6 py-5">
        <QueryView atom={deliverTo}>
          {(rows) => <CustomerPriceTable rows={rows} limit={LIMIT} showCustomer={false} />}
        </QueryView>
        <div className="grid gap-1.5 sm:max-w-sm">
          <span className="text-sm font-medium" id={`add-deliver-to-${address.id}`}>
            Add a deliver-to price
          </span>
          <Select
            value=""
            onValueChange={(value) => {
              const price = addable.find((p) => String(p.id) === value);
              if (price) setAdding(price);
            }}
          >
            <SelectTrigger aria-labelledby={`add-deliver-to-${address.id}`} className="w-full">
              <SelectValue
                placeholder={addable.length ? "Choose a part" : "No other parts have prices"}
              />
            </SelectTrigger>
            <SelectContent>
              {addable.map((p) => (
                <SelectItem key={p.id} value={String(p.id)}>
                  {p.partNo}
                  {p.customerPartNo ? ` · ${p.customerPartNo}` : ""}
                  {p.description ? ` · ${p.description}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-muted-foreground text-xs">
            Starts from the part's default bands; change them before saving.
          </p>
        </div>
      </div>
    </>
  );
}
