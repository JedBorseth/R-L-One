import type { QuotedOutwork, Supplier as SupplierRow } from "@rl-one/domain";
import type { StepSheets } from "./step-sheets";

/** How an outwork order starts from what the quote priced the work at. */
export interface QuotedStart {
  /** Empty when the quote names nobody on the supplier list. */
  readonly supplierCode: string;
  readonly quantity: number | undefined;
  readonly unitCode: string;
  /** Undefined when the quote had none, or had it in a currency the supplier doesn't bill in. */
  readonly price: number | undefined;
  readonly shipping: number | undefined;
  /** What to check before raising it; null when the quote said everything. */
  readonly check: string | null;
}

const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

type Supplier = Pick<SupplierRow, "code" | "name" | "currencyCode">;

/** The supplier a quote names, by its code or name; a longer or shorter name if only one fits. */
export const supplierNamed = <S extends Supplier>(
  typed: string,
  suppliers: ReadonlyArray<S>,
): S | undefined => {
  const said = key(typed);
  if (said === "") return undefined;
  const exact = suppliers.find((s) => key(s.name) === said || key(s.code) === said);
  if (exact || said.length < 4) return exact;
  const near = suppliers.filter(
    (s) => key(s.name).startsWith(said) || (key(s.name).length > 3 && said.startsWith(key(s.name))),
  );
  return near.length === 1 ? near[0] : undefined;
};

/**
 * The order's figures from the quote's: a price for each piece stays for each piece, though the
 * supplier gets sheets, and one for the order is one lot.
 */
export const quotedStart = (
  quoted: QuotedOutwork,
  pieces: number,
  sheets: StepSheets | null,
  suppliers: ReadonlyArray<Supplier>,
): QuotedStart => {
  const supplier = supplierNamed(quoted.supplier, suppliers);
  const comparable = supplier === undefined || supplier.currencyCode === quoted.currencyCode;
  const checks = [
    ...(quoted.supplier !== "" && supplier === undefined
      ? [
          `The quote priced it with "${quoted.supplier}", who isn't on the supplier list by that name.`,
        ]
      : []),
    ...(comparable || (quoted.price === null && quoted.shipping === null)
      ? []
      : [
          `The quote priced it in ${quoted.currencyCode} and ${supplier?.name} bills in ${supplier?.currencyCode}: type the price they confirm.`,
        ]),
  ];
  return {
    supplierCode: supplier?.code ?? "",
    ...(quoted.per === "order"
      ? { quantity: 1, unitCode: "LOT" }
      : {
          quantity: pieces > 0 ? pieces : (sheets?.makes ?? undefined),
          unitCode: "EAC",
        }),
    price: comparable ? (quoted.price ?? undefined) : undefined,
    shipping: comparable ? (quoted.shipping ?? undefined) : undefined,
    check: checks.length > 0 ? checks.join(" ") : null,
  };
};
