import { useAtomValue } from "@effect/atom-react";
import type { PriceCurrency, ReferenceCode } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { PriceInput } from "@/components/price-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cadTwin } from "@/lib/price-twin";
import { taxCodesAtom } from "@/rpc/suppliers";

/**
 * What keying a supplier's invoice, correcting one and recording its credit note share: the tax
 * by code, and the purchase order or job a charge is for.
 */

export const round2 = (value: number) => Math.round(value * 100) / 100;

/** A typed number, thousands commas allowed ("1,250.50"): null when blank, NaN when unreadable. */
export const typedNumber = (text: string) => {
  const typed = text.trim();
  if (typed === "") return null;
  return Number(/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(typed) ? typed.replaceAll(",", "") : typed);
};

let nextKey = 1;
/** A key for a row as it is added. */
export const rowKey = () => nextKey++;

// ---- Tax ------------------------------------------------------------------------------------

/** The tax at one code: `value` "" is the code's rate on the goods and charges. */
export interface TaxRow {
  readonly key: number;
  readonly code: string;
  readonly value: string;
}

/**
 * The first row for a supplier: its own tax code, worked out until somebody types over it. `old` is
 * a code the supplier still carries that can't be worked out, retired or with no rate: the row is
 * left for whoever keys the bill to fill in. Neither until the codes have loaded.
 */
export const taxRowsFor = (
  code: string | null | undefined,
  codes: ReadonlyArray<ReferenceCode>,
): { readonly rows: ReadonlyArray<TaxRow>; readonly old: string | null } => {
  if (!code || codes.length === 0) return { rows: [], old: null };
  return rateOf(codes, code) === null
    ? { rows: [{ key: 0, code: "", value: "" }], old: code }
    : { rows: [{ key: 0, code, value: "" }], old: null };
};

/** Said when a bill is saved with that row untouched, so no tax is never taken for granted. */
export const TAX_NOT_CHOSEN =
  "Choose the tax on the supplier's document, or remove the tax line if it has none.";

/** Why the tax isn't filled in, and where to put it right for next time. */
export function OldTaxCodeNote({
  supplierCode,
  code,
}: {
  readonly supplierCode: string;
  readonly code: string;
}) {
  return (
    <p role="note" className="bg-warning-soft text-warning-ink mb-3 rounded-lg px-3 py-2.5 text-sm">
      {supplierCode} still has tax code {code}, which is no longer used or has no rate, so the tax
      isn't filled in. Choose it from the supplier's document, and correct the{" "}
      <Link
        to="/suppliers/$code"
        params={{ code: supplierCode }}
        className="font-medium underline underline-offset-2"
      >
        supplier's Purchase tax code
      </Link>{" "}
      for next time.
    </p>
  );
}

export const useTaxCodes = (): ReadonlyArray<ReferenceCode> =>
  AsyncResult.getOrElse(useAtomValue(taxCodesAtom), () => []);

const rateOf = (codes: ReadonlyArray<ReferenceCode>, code: string) => {
  const rate = codes.find((c) => c.code === code)?.attributes.ratePct;
  return typeof rate === "number" ? rate : null;
};

/** A row's tax: as typed, else its code's rate on `base`; null when neither gives one. */
const taxOf = (row: TaxRow, base: number, codes: ReadonlyArray<ReferenceCode>) => {
  const typed = typedNumber(row.value);
  if (typed !== null) return typed;
  const rate = rateOf(codes, row.code);
  return rate === null ? null : round2((Math.max(base, 0) * rate) / 100);
};

export const taxTotal = (
  rows: ReadonlyArray<TaxRow>,
  base: number,
  codes: ReadonlyArray<ReferenceCode>,
) => round2(rows.reduce((sum, row) => sum + (taxOf(row, base, codes) || 0), 0));

/** The rows as the server takes them, or what is wrong with one. */
export const taxesToSave = (
  rows: ReadonlyArray<TaxRow>,
  base: number,
  codes: ReadonlyArray<ReferenceCode>,
): ReadonlyArray<{ taxCode: string; value: number }> | string => {
  const taxes: Array<{ taxCode: string; value: number }> = [];
  for (const row of rows) {
    if (row.code === "" && row.value.trim() === "") continue;
    if (row.code === "") return "Choose the tax code of each tax.";
    const value = taxOf(row, base, codes);
    if (value === null || !Number.isFinite(value) || value < 0) {
      return `Type the ${row.code} tax as an amount, 0 or more.`;
    }
    if (taxes.some((t) => t.taxCode === row.code)) {
      return `Tax code ${row.code} is there twice: put its tax on one line.`;
    }
    taxes.push({ taxCode: row.code, value: round2(value) });
  }
  return taxes;
};

/** The tax on a supplier's document, a row for each code. */
export function TaxFields({
  rows,
  onChange,
  base,
  currency,
}: {
  readonly rows: ReadonlyArray<TaxRow>;
  readonly onChange: (rows: ReadonlyArray<TaxRow>) => void;
  /** Goods and charges before tax: what a rate is worked out on. */
  readonly base: number;
  /** What the document is in. */
  readonly currency: PriceCurrency;
}) {
  const codes = useTaxCodes();
  const set = (key: number, patch: Partial<TaxRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  return (
    <div className="grid gap-2">
      {rows.map((row, i) => {
        const worked = taxOf({ ...row, value: "" }, base, codes);
        return (
          <div key={row.key} className="flex flex-wrap items-center gap-2">
            <Select value={row.code} onValueChange={(code) => set(row.key, { code })}>
              <SelectTrigger className="w-64" aria-label={`Tax code, ${i + 1}`}>
                <SelectValue placeholder="Tax code" />
              </SelectTrigger>
              <SelectContent>
                {row.code !== "" && !codes.some((c) => c.code === row.code) && (
                  <SelectItem value={row.code}>{row.code}</SelectItem>
                )}
                {codes.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    {c.description ? `${c.code} · ${c.description}` : c.code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <PriceInput
              twin={cadTwin(currency)}
              decimals={2}
              aria-label={`Tax, ${i + 1}`}
              className="w-32 text-right"
              inputMode="decimal"
              placeholder={worked === null ? "" : worked.toFixed(2)}
              value={row.value}
              onChange={(e) => set(row.key, { value: e.target.value })}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove tax ${i + 1}`}
              onClick={() => onChange(rows.filter((other) => other.key !== row.key))}
            >
              <Trash2Icon />
            </Button>
          </div>
        );
      })}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...rows, { key: rowKey(), code: "", value: "" }])}
        >
          <PlusIcon />
          Add tax
        </Button>
      </div>
    </div>
  );
}

// ---- What a charge is for -------------------------------------------------------------------

/** The purchase order or job a charge is for, as typed. */
export interface ChargeFor {
  readonly for: "none" | "po" | "job";
  readonly forNo: string;
}
export const forNothing: ChargeFor = { for: "none", forNo: "" };
export const forPo = (poNo: number): ChargeFor => ({ for: "po", forNo: String(poNo) });

/** As the server takes it, or what is wrong with it. */
export const chargeForToSave = (
  charge: ChargeFor,
): { readonly poNo?: number; readonly worksOrderNo?: number } | string => {
  if (charge.for === "none") return {};
  const number = Number(charge.forNo.trim());
  if (!Number.isInteger(number) || number <= 0) {
    return `Type the ${charge.for === "po" ? "purchase order" : "job"} number the charge is for.`;
  }
  return charge.for === "po" ? { poNo: number } : { worksOrderNo: number };
};

/** Its cost goes on the job named, or on the jobs the purchase order buys for. */
export function ChargeForFields({
  value,
  onChange,
  name,
}: {
  readonly value: ChargeFor;
  readonly onChange: (value: ChargeFor) => void;
  /** "charge 1", to name the fields apart. */
  readonly name: string;
}) {
  return (
    <>
      <Select
        value={value.for}
        onValueChange={(next) => onChange({ for: next as ChargeFor["for"], forNo: "" })}
      >
        <SelectTrigger className="w-36" aria-label={`What ${name} is for`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">No PO or job</SelectItem>
          <SelectItem value="po">For PO</SelectItem>
          <SelectItem value="job">For job</SelectItem>
        </SelectContent>
      </Select>
      {value.for !== "none" && (
        <Input
          reads="text"
          aria-label={value.for === "po" ? `PO number, ${name}` : `Job number, ${name}`}
          className="w-28"
          inputMode="numeric"
          autoComplete="off"
          value={value.forNo}
          onChange={(e) => onChange({ ...value, forNo: e.target.value })}
        />
      )}
    </>
  );
}
