import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type InvoiceTaxCheck,
  type InvoiceTaxProblem,
  type invoiceTaxWarning,
  provinceLabel,
  type ShipToTax,
  type TaxPlace,
  type TaxProblem,
  taxedByProvince,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { WhenOpen } from "@/components/links";
import { useAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { customerAtom, shipToTaxAtom } from "@/rpc/customers";
import { type CodeOption, useTaxCodeOptions } from "./code-choices";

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
 * has none for the place, so they are taxed at the customer's. For an address with its own code,
 * warns when that is retired or has no rate. Shows nothing while its province or the customer's
 * is blank.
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
  if (address.taxCode !== null) {
    return (
      <TaxProblemNote
        customerCode={customerCode}
        address={address}
        on="customer"
        {...(className === undefined ? {} : { className })}
      />
    );
  }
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

/**
 * A problem with a tax code at a place (`taxProblems`), in words. `names` puts a code's
 * description beside it.
 */
export function taxProblemText(
  found: {
    readonly problem: TaxProblem;
    readonly taxCode: string | null;
    readonly placeTaxCode: string | null;
    readonly place: TaxPlace;
  },
  names: ReadonlyArray<CodeOption> = [],
): string {
  const name = (code: string | null) =>
    names.find((option) => option.value === code)?.label ?? code ?? "";
  const place = provinceLabel(found.place);
  const code = name(found.taxCode);
  switch (found.problem) {
    case "no_code":
      return "There is no tax code on the customer: its invoices can't be issued until it has one.";
    case "no_rate":
      return `Tax code ${found.taxCode} has no rate set: an invoice at it shows no tax and can't be issued until accounting sets the rate on Setup > Codes, or picks another code.`;
    case "wrong_tax":
      return `The customer's tax code is ${code}, but Setup > Tax by province has ${name(found.placeTaxCode)} for ${place}.`;
    case "no_place_code":
      return `The customer's tax code is ${code}, and Setup > Tax by province has none for ${place}, so nothing says whether it is right there.`;
    case "no_pst":
      return `Charged ${code}: ${place}'s PST is left off. That is right only if the customer is PST exempt; keep its PST number under Tax number.`;
    case "retired":
      return `Tax code ${found.taxCode} is retired in Setup > Codes, and is still charged here.${
        found.placeTaxCode === null || found.placeTaxCode === found.taxCode
          ? ""
          : ` Setup > Tax by province has ${name(found.placeTaxCode)} for ${place}.`
      } Pick a code that is in use.`;
  }
}

/**
 * What goods for a customer are taxed at: delivered to `address`, or to the account's own when it
 * is null. Null while it loads, and without the right to see customers.
 */
export function useShipToTax(
  customerCode: string,
  address: (TaxPlace & { readonly taxCode: string | null }) | null,
): {
  readonly tax: ShipToTax;
  readonly place: TaxPlace;
  readonly customerTaxCode: string | null;
} | null {
  const allowed = useAccess().canCall("taxForShipTo") && customerCode !== "";
  const account = useAtomValue(queryIf(allowed, () => customerAtom(customerCode as CustomerCode)));
  const customer = AsyncResult.isSuccess(account) ? account.value : null;
  const place = address ?? customer;
  const found = useAtomValue(
    queryIf(allowed && place !== null, () =>
      shipToTaxAtom(
        customerCode,
        place?.region ?? "",
        place?.country ?? "",
        address?.taxCode ?? null,
      ),
    ),
  );
  const tax = AsyncResult.isSuccess(found) ? found.value : null;
  return tax === null || place === null || customer === null
    ? null
    : { tax, place, customerTaxCode: customer.taxCode };
}

/**
 * Warns that goods for a customer would be taxed at a code that does not fit where they go, has
 * no rate, or is missing. Shows nothing when there is nothing to check. A PST-exempt customer's
 * code is a note on its own page (`on="customer"`), not a warning on everything it orders.
 */
export function TaxProblemNote({
  customerCode,
  address,
  on,
  className,
}: {
  readonly customerCode: string;
  /** Null: the account's own address. */
  readonly address: (TaxPlace & { readonly taxCode: string | null }) | null;
  readonly on: "customer" | "order" | "invoice";
  readonly className?: string;
}) {
  const found = useShipToTax(customerCode, address);
  const { options } = useTaxCodeOptions();
  if (found === null) return null;
  const { taxCode, placeTaxCode, problem } = found.tax;
  if (problem === null || problem === "no_pst") return null;
  return (
    <TaxNote {...(className === undefined ? {} : { className })}>
      <p>
        {taxProblemText({ problem, taxCode, placeTaxCode, place: found.place }, options)}{" "}
        {problem === "wrong_tax" &&
          (on === "invoice"
            ? "Pick the right code on each line, and correct the customer's for next time."
            : "Ask accounting which is right before anything is invoiced.")}{" "}
        {on !== "customer" && (
          <WhenOpen to="/customers/$code">
            <Link
              to="/customers/$code"
              params={{ code: customerCode }}
              search={{ tab: "details" }}
              className="font-medium underline underline-offset-4"
            >
              Open the customer
            </Link>
          </WhenOpen>
        )}
      </p>
    </TaxNote>
  );
}

/** What is wrong with the codes on a pending invoice's lines (`taxProblem`), and what to do. */
export const invoiceProblemText = (found: InvoiceTaxProblem): string =>
  found.problem === "no_code" || found.problem === "no_rate"
    ? taxProblemText(found)
    : `${taxProblemText(found)} This invoice is taxed at ${found.taxCode}: if that is wrong, change the lines' tax code with Edit before issuing, and correct ${
        found.problem === "retired" && found.addressNumber !== null
          ? `the one on delivery address ${found.addressNumber} or the customer`
          : "the customer's"
      }.`;

/** Why a pending invoice's tax needs a look (`invoiceTaxWarning`), and what to do about it. */
export function invoiceTaxText(
  check: InvoiceTaxCheck,
  warning: NonNullable<ReturnType<typeof invoiceTaxWarning>>,
): string {
  const { addressNumber, addressTaxCode, customerTaxCode, ownTaxCode } = check;
  const place = provinceLabel(check.address);
  const where = `Delivery address ${addressNumber} is in ${place}, but the customer is billed in ${provinceLabel(check.customer)}.`;
  if (warning === "pst_added") {
    return `${where} Setup > Tax by province has ${addressTaxCode} for ${place}, which charges PST; the customer's own code, ${customerTaxCode}, doesn't. Check that PST is due. If the customer is PST exempt, change the lines' tax code with Edit before issuing, and set the address's code for next time.`;
  }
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
