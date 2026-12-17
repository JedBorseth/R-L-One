import { useAtomValue } from "@effect/atom-react";
import { type CustomerCode, QUOTE_JOINS, type QuotePriceUnit } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { CUSTOMER_REF_LABEL } from "@/lib/customer-ref";
import { formatInteger } from "@/lib/format";
import { deliveryAddressesAtom } from "@/rpc/customers";
import type { QuoteCopyValue } from "./editor/draft";
import { QField } from "./fields";

const DEFAULT_ADDRESS = "default";
const NO_JOIN = "none-set";

/**
 * The customer's copy fields (rl-erp's "On the quote PDF" fields and its PDF builder's
 * choices; docs/quoting.md, "The customer's copy"): our ref, join, print and price
 * unit, where it ships, which breaks print, the delivered price, and the note, attention,
 * special instructions and "Approved by" line. Saved with the quote and kept as sent. The
 * customer's name for the item ("Your ref") is set beside the title, in the quote details.
 */
export function CustomerCopyFields({
  value,
  onChange,
  customerCode,
  quantities,
  hasFreight,
  printedDefault,
  readOnly,
}: {
  readonly value: QuoteCopyValue;
  readonly onChange: (patch: Partial<QuoteCopyValue>) => void;
  readonly customerCode: string | null;
  /** The quote's break quantities, for "Breaks on the copy". */
  readonly quantities: ReadonlyArray<number>;
  /** Some break prices freight, so a delivered price can print. */
  readonly hasFreight: boolean;
  /** What Printed prints when left blank: the colours the quote prints with, or PLAIN. */
  readonly printedDefault: string;
  readonly readOnly: boolean;
}) {
  const id = useId();
  // Ship to and attention are contact details: hidden for staff without contacts.view.
  const seesContacts = useAccess().can("contacts.view");
  const f = (name: string) => `${id}-${name}`;
  const text = (key: "ourRef" | "printed" | "attention" | "approvedBy") => ({
    id: f(key),
    value: value[key],
    disabled: readOnly,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange({ [key]: e.target.value }),
  });
  const hidden = new Set(value.hiddenQuantities);
  const joins: ReadonlyArray<string> =
    value.join !== "" && !(QUOTE_JOINS as ReadonlyArray<string>).includes(value.join)
      ? [...QUOTE_JOINS, value.join]
      : QUOTE_JOINS;

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <QField
          label="Our ref (item #)"
          htmlFor={f("ourRef")}
          hint={`Blank prints the quote number. ${CUSTOMER_REF_LABEL} (set in Quote details) prints under it as “Your ref”.`}
        >
          <Input {...text("ourRef")} />
        </QField>
        <QField label="Join" htmlFor={f("join")}>
          <Select
            value={value.join === "" ? NO_JOIN : value.join}
            disabled={readOnly}
            onValueChange={(v) => onChange({ join: v === NO_JOIN ? "" : v })}
          >
            <SelectTrigger id={f("join")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_JOIN}>—</SelectItem>
              {joins.map((j) => (
                <SelectItem key={j} value={j}>
                  {j}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </QField>
        <QField
          label="Printed"
          htmlFor={f("printed")}
          hint="Blank prints what the quote prints with."
        >
          <Input {...text("printed")} placeholder={printedDefault} />
        </QField>
        <QField label="Price per" htmlFor={f("priceUnit")}>
          <Select
            value={value.priceUnit}
            disabled={readOnly}
            onValueChange={(v) => onChange({ priceUnit: v as QuotePriceUnit })}
          >
            <SelectTrigger id={f("priceUnit")} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="each">each</SelectItem>
              <SelectItem value="per_m">per M (1,000)</SelectItem>
            </SelectContent>
          </Select>
        </QField>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {seesContacts && (
          <QField label="Ship to" htmlFor={f("shipTo")}>
            {customerCode === null ? (
              <p className="text-muted-foreground text-sm">Pick a customer first.</p>
            ) : (
              <ShipToSelect
                id={f("shipTo")}
                customerCode={customerCode}
                value={value.shipToAddressId}
                readOnly={readOnly}
                onChange={(shipToAddressId) => onChange({ shipToAddressId })}
              />
            )}
          </QField>
        )}
        {seesContacts && (
          <QField label="Attention" htmlFor={f("attention")}>
            <Input {...text("attention")} placeholder="Blank prints the quote's contact" />
          </QField>
        )}
        <QField label="Approved by" htmlFor={f("approvedBy")}>
          <Input {...text("approvedBy")} placeholder="Blank leaves a line to sign" />
        </QField>
      </div>

      <fieldset className="m-0 grid gap-2 border-0 p-0">
        <legend className="text-muted-foreground mb-1 text-xs font-medium">
          Breaks on the copy
        </legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {quantities.map((q) => {
            const boxId = f(`break-${q}`);
            return (
              <div key={q} className="flex items-center gap-2">
                <Checkbox
                  id={boxId}
                  checked={!hidden.has(q)}
                  disabled={readOnly}
                  onCheckedChange={(on) =>
                    onChange({
                      hiddenQuantities:
                        on === true
                          ? value.hiddenQuantities.filter((h) => h !== q)
                          : [...value.hiddenQuantities, q].sort((a, b) => a - b),
                    })
                  }
                />
                <Label htmlFor={boxId} className="text-sm font-normal tabular-nums">
                  {formatInteger(q)}
                </Label>
              </div>
            );
          })}
          {hasFreight && (
            <div className="flex items-center gap-2 sm:ml-auto">
              <Checkbox
                id={f("delivered")}
                checked={value.showDelivered}
                disabled={readOnly}
                onCheckedChange={(on) => onChange({ showDelivered: on === true })}
              />
              <Label htmlFor={f("delivered")} className="text-sm font-normal">
                Show delivered price
              </Label>
            </div>
          )}
        </div>
      </fieldset>

      <div className="grid gap-3 md:grid-cols-2">
        <QField label="Note to the customer (top of the copy)" htmlFor={f("note")}>
          <Textarea
            id={f("note")}
            rows={2}
            value={value.note}
            disabled={readOnly}
            placeholder="Thanks for the chance to quote…"
            onChange={(e) => onChange({ note: e.target.value })}
          />
        </QField>
        <QField label="Special instructions" htmlFor={f("special")}>
          <Textarea
            id={f("special")}
            rows={2}
            value={value.specialInstructions}
            disabled={readOnly}
            onChange={(e) => onChange({ specialInstructions: e.target.value })}
          />
        </QField>
      </div>
    </div>
  );
}

function ShipToSelect({
  id,
  customerCode,
  value,
  readOnly,
  onChange,
}: {
  readonly id: string;
  readonly customerCode: string;
  readonly value: number | null;
  readonly readOnly: boolean;
  readonly onChange: (addressId: number | null) => void;
}) {
  const result = useAtomValue(deliveryAddressesAtom(customerCode as CustomerCode));
  const addresses = AsyncResult.isSuccess(result) ? result.value : [];
  return (
    <Select
      value={value === null ? DEFAULT_ADDRESS : String(value)}
      disabled={readOnly}
      onValueChange={(v) => onChange(v === DEFAULT_ADDRESS ? null : Number(v))}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={DEFAULT_ADDRESS}>Their default delivery address</SelectItem>
        {addresses.map((a) => (
          <SelectItem key={a.id} value={String(a.id)}>
            {a.number}. {a.name || a.addressLines[0] || a.city}
          </SelectItem>
        ))}
        {value !== null && !addresses.some((a) => a.id === value) && (
          <SelectItem value={String(value)}>Address {value}</SelectItem>
        )}
      </SelectContent>
    </Select>
  );
}
