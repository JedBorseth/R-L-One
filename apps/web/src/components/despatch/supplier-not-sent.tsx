import { type DropShipSupply, supplierNotSentText } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";
import { PurchaseOrderLink } from "@/components/links";
import { TickLabel } from "@/components/tick-box";
import { whoCan } from "@/lib/who-can";
import { warningBar } from "./notice";

/** The PO a supplier ships these goods direct on, when nobody has sent it to them; else null. */
export const notSentSupply = (
  supply: DropShipSupply | null | undefined,
  direct: boolean,
): DropShipSupply | null => (direct && supply?.notSent ? supply : null);

/** Each of these POs once, whatever lines they supply. */
export const unsentPos = (
  supplies: ReadonlyArray<DropShipSupply | null>,
): ReadonlyArray<DropShipSupply> => [
  ...new Map(supplies.flatMap((s) => (s === null ? [] : [[s.poNo, s] as const]))).values(),
];

/** Why it can't ship until the box is ticked. */
export const SUPPLIER_NOT_SENT =
  "Send the supplier its PO first, or tick that it already has the order";

/**
 * Warns that goods about to ship direct were never ordered from their supplier as far as RL One
 * knows (docs/transport.md, "Shipped direct"): billing them would bill goods nobody is sending.
 */
export function SupplierNotSent({
  unsent,
  has,
  onChange,
}: {
  readonly unsent: ReadonlyArray<DropShipSupply>;
  /** Ticked: the supplier has the order all the same. */
  readonly has: boolean;
  readonly onChange: (has: boolean) => void;
}) {
  if (unsent.length === 0) return null;
  return (
    <fieldset className={warningBar} data-testid="supplier-not-sent">
      <legend className="sr-only">The supplier has not been sent the order</legend>
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="grid gap-2">
        {unsent.map((supply) => (
          <p key={supply.poNo}>
            <span className="font-medium">{supplierNotSentText(supply)}.</span> Send it from{" "}
            <PurchaseOrderLink poNo={supply.poNo}>PO {supply.poNo}</PurchaseOrderLink>:{" "}
            {whoCan("purchasing.edit")} can.
          </p>
        ))}
        <TickLabel checked={has} onChange={onChange}>
          The supplier already has {unsent.length === 1 ? "this order" : "these orders"}
        </TickLabel>
      </div>
    </fieldset>
  );
}
