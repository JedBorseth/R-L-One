import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type InvoiceDetail,
  provinceLabel,
  type ReferenceCode,
  type TaxPlace,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TaxNote, useShipToTax } from "@/components/customers/tax-warning";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { deliveryAddressesAtom } from "@/rpc/customers";
import { invoiceTaxCodesAtom } from "@/rpc/invoices";
import { chargesPst, taxCodeLabel } from "./tax-codes";

type Found = NonNullable<ReturnType<typeof useShipToTax>>;

/** Why goods going there are charged `code`, in words: the rule that chose it (`ShipToTax`). */
export function taxReason(
  code: string,
  { tax, place, customerTaxCode }: Found,
  ownTaxCode: string | null,
  codes: ReadonlyArray<ReferenceCode>,
): string {
  const name = (of: string) => taxCodeLabel(codes, of);
  const where = provinceLabel(place);
  if (code !== tax.taxCode) {
    return `${name(code)}: chosen on the line.${tax.taxCode === null ? "" : ` Without that it would be ${name(tax.taxCode)}.`}`;
  }
  if (ownTaxCode !== null) return `${name(code)}: the delivery address's own tax code.`;
  switch (tax.basis) {
    case "customer":
      return `${name(code)}: the customer's tax code.`;
    case "exempt":
      return `${name(code)}: the customer's 0% code, which it keeps wherever it takes delivery in its country.`;
    case "province":
      return code === customerTaxCode
        ? `${name(code)}: the customer's tax code, and the one for ${where}.`
        : `${name(code)}: the tax code for ${where}, where the goods go${customerTaxCode === null ? "" : `, in place of the customer's, ${name(customerTaxCode)}`} (Setup > Tax by province).`;
    case "none":
      return `${name(code)}: the customer's tax code. Setup > Tax by province has none for ${where}.`;
  }
}

/**
 * Why each tax code on an invoice is charged. `warnPst` also warns that the province's code adds a
 * PST the customer's own leaves off; a saved invoice says that itself (`invoiceTaxWarning`).
 */
export function TaxReasons({
  customerCode,
  address,
  lineCodes,
  warnPst = false,
}: {
  readonly customerCode: string;
  /** Null: the account's own address. */
  readonly address: (TaxPlace & { readonly taxCode: string | null }) | null;
  /** The code of each line, the default already worked out; null for none. */
  readonly lineCodes: ReadonlyArray<string | null>;
  readonly warnPst?: boolean;
}) {
  const found = useShipToTax(customerCode, address);
  const codes = AsyncResult.getOrElse(useAtomValue(invoiceTaxCodesAtom), () => null);
  const used = [...new Set(lineCodes)].filter((code) => code !== null);
  if (found === null || codes === null || used.length === 0) return null;
  const { tax, place, customerTaxCode } = found;
  const addsPst =
    address?.taxCode == null &&
    tax.basis === "province" &&
    customerTaxCode !== null &&
    used.some((code) => code === tax.taxCode) &&
    chargesPst(codes, tax.taxCode) &&
    !chargesPst(codes, customerTaxCode);
  return (
    <>
      {warnPst && addsPst && (
        <TaxNote>
          <p>
            PST is charged because the goods go to {provinceLabel(place)}; the customer's own code
            leaves it off. Check that it is due: if the customer is PST exempt, pick another tax
            code on the lines.
          </p>
        </TaxNote>
      )}
      <ul aria-label="Why this tax" className="text-muted-foreground grid gap-0.5 text-[13px]">
        {used.map((code) => (
          <li key={code}>{taxReason(code, found, address?.taxCode ?? null, codes)}</li>
        ))}
      </ul>
    </>
  );
}

/** The reasons for the tax on an invoice still to issue; an issued one keeps what it was given. */
export function InvoiceTaxReasons({ invoice }: { readonly invoice: InvoiceDetail }) {
  const pending = invoice.status === "pending" && invoice.type !== "credit_note";
  const elsewhere = invoice.deliveryAddressId !== null;
  const allowed = useAccess().canCall("listDeliveryAddresses");
  const addresses = AsyncResult.getOrElse(
    useAtomValue(
      queryIf(pending && elsewhere && allowed, () =>
        deliveryAddressesAtom(invoice.customerCode as CustomerCode),
      ),
    ),
    () => null,
  );
  const address = addresses?.find((a) => a.id === invoice.deliveryAddressId) ?? null;
  if (!pending || (elsewhere && address === null)) return null;
  return (
    <TaxReasons
      customerCode={invoice.customerCode}
      address={address}
      lineCodes={invoice.lines.filter((l) => l.depositInvoiceNo === null).map((l) => l.taxCode)}
    />
  );
}
