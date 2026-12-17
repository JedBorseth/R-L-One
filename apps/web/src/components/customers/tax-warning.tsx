import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type InvoiceTaxCheck,
  provinceLabel,
  type TaxPlace,
  taxedAtCustomersCode,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { customerAtom } from "@/rpc/customers";
import { useTaxCodeOptions } from "./code-choices";

/** The box every tax warning is shown in. */
export function TaxNote({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <div
      role="note"
      aria-label="Tax warning"
      className={cn(
        "bg-warning-soft text-warning-ink flex gap-2 rounded-lg px-3 py-2.5 text-sm",
        className,
      )}
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="grid min-w-0 gap-1">{children}</div>
    </div>
  );
}

/**
 * Warns that goods sent to this address are taxed at the customer's code though it is in
 * another province, or country, than the customer is billed in. Shows nothing once the address
 * has a tax code of its own, or while either province is blank.
 */
export function AddressTaxWarning({
  customerCode,
  address,
  className,
}: {
  readonly customerCode: CustomerCode;
  readonly address: TaxPlace & { readonly taxCode: string | null };
  readonly className?: string;
}) {
  const result = useAtomValue(customerAtom(customerCode));
  const { options } = useTaxCodeOptions();
  const customer = AsyncResult.isSuccess(result) ? result.value : undefined;
  if (customer === undefined || !taxedAtCustomersCode(customer, address)) return null;
  const code = options.find((o) => o.value === customer.taxCode)?.label ?? customer.taxCode;
  return (
    <TaxNote {...(className === undefined ? {} : { className })}>
      <p>
        This address is in {provinceLabel(address)}, but the customer is billed in{" "}
        {provinceLabel(customer)}.{" "}
        {code === null ? (
          "The customer has no tax code yet, so nothing says how goods delivered here are taxed."
        ) : (
          <>
            Goods delivered here will be taxed at the customer's code,{" "}
            <strong className="font-semibold">{code}</strong>.
          </>
        )}{" "}
        You may need to choose another tax code for this address.
      </p>
    </TaxNote>
  );
}

/** Why a pending invoice's tax needs a look (`invoiceTaxWarning`), and what to do about it. */
export function invoiceTaxText(
  check: InvoiceTaxCheck,
  warning: "no_address_code" | "raised_at_customers_code",
): string {
  const { addressNumber, addressTaxCode, customerTaxCode } = check;
  const where = `Delivery address ${addressNumber} is in ${provinceLabel(check.address)}, but the customer is billed in ${provinceLabel(check.customer)}.`;
  if (warning === "raised_at_customers_code") {
    return `${where} The address has its own tax code, ${addressTaxCode}, but lines on this invoice are taxed at the customer's, ${customerTaxCode}. Setting the address's code does not change an invoice already raised: if it should be ${addressTaxCode}, change those lines with Edit before issuing.`;
  }
  return customerTaxCode === null
    ? `${where} Neither has a tax code yet: give the address one, or choose it on each line with Edit, before issuing.`
    : `${where} The address has no tax code of its own, so this invoice is taxed at the customer's, ${customerTaxCode}. If that is wrong, change the lines' tax code with Edit before issuing, and set the address's code for next time.`;
}
