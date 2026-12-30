import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type InvoiceTaxCheck,
  provinceLabel,
  type TaxPlace,
  taxedByProvince,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { customerAtom, shipToTaxAtom } from "@/rpc/customers";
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
 * For an address in another province, or country, than the customer is billed in, with no tax
 * code of its own: the code its goods will take, from Setup > Tax by province. Warns when Setup
 * has none for the place, so they are taxed at the customer's. Shows nothing for an address
 * with its own code, or while its province or the customer's is blank.
 */
export function AddressTaxNote({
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
  const elsewhere = customer !== undefined && taxedByProvince(customer, address);
  const found = useAtomValue(
    queryIf(elsewhere, () => shipToTaxAtom(customerCode, address.region, address.country)),
  );
  const tax = AsyncResult.isSuccess(found) ? found.value : null;
  if (!elsewhere || tax === null) return null;
  const code = options.find((o) => o.value === tax.taxCode)?.label ?? tax.taxCode;
  if (tax.basis !== "none") {
    return code === null ? null : (
      <p className="text-muted-foreground text-[13px]">
        Taxed at {code}
        {tax.basis === "province"
          ? `, the code for ${provinceLabel(address)}.`
          : ", the customer's code."}
      </p>
    );
  }
  return (
    <TaxNote {...(className === undefined ? {} : { className })}>
      <p>
        Setup has no tax code for {provinceLabel(address)}, and the customer is billed in{" "}
        {provinceLabel(customer)}.{" "}
        {code === null ? (
          "The customer has no tax code either, so nothing says how goods delivered here are taxed."
        ) : (
          <>
            Goods delivered here will be taxed at the customer's code,{" "}
            <strong className="font-semibold">{code}</strong>.
          </>
        )}{" "}
        Choose the tax code for this address.
      </p>
    </TaxNote>
  );
}

/** Why a pending invoice's tax needs a look (`invoiceTaxWarning`), and what to do about it. */
export function invoiceTaxText(
  check: InvoiceTaxCheck,
  warning: "no_address_code" | "raised_at_customers_code",
): string {
  const { addressNumber, addressTaxCode, customerTaxCode, ownTaxCode } = check;
  const place = provinceLabel(check.address);
  const where = `Delivery address ${addressNumber} is in ${place}, but the customer is billed in ${provinceLabel(check.customer)}.`;
  if (warning === "raised_at_customers_code") {
    const whose = ownTaxCode
      ? `The address has its own tax code, ${addressTaxCode}`
      : `The tax code for ${place} is ${addressTaxCode}`;
    return `${where} ${whose}, but lines on this invoice are taxed at the customer's, ${customerTaxCode}. An invoice already raised keeps the code it was raised with: if it should be ${addressTaxCode}, change those lines with Edit before issuing.`;
  }
  return customerTaxCode === null
    ? `${where} Neither the address, the customer nor Setup has a tax code for it: give the address one, or choose it on each line with Edit, before issuing.`
    : `${where} Neither the address nor Setup has a tax code for ${place}, so this invoice is taxed at the customer's, ${customerTaxCode}. If that is wrong, change the lines' tax code with Edit before issuing, and set the address's code for next time.`;
}
