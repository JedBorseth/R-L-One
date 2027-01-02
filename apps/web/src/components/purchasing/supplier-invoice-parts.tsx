import { useAtomValue } from "@effect/atom-react";
import type { PriceCurrency, ReferenceCode } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Choice } from "@/components/choice";
import type { Column } from "@/components/data-table";
import { FieldBox } from "@/components/field-box";
import { ClosedDateNote, NoPeriodNote } from "@/components/finance/closed-date";
import { PartLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import { boardSize } from "@/components/stock/part-no";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cadTwin } from "@/lib/price-twin";
import { taxCodesAtom } from "@/rpc/suppliers";

/** What keying a supplier's invoice, correcting one and recording its credit note share. */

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

/** What is wrong with an invoice's number and dates, or null. */
export const headProblem = (invoiceNo: string, invoiceDate: string, dueDate: string) => {
  if (!invoiceNo.trim()) return "Enter the supplier's invoice number.";
  if (!invoiceDate) return "Enter the invoice date.";
  return dueDate && dueDate < invoiceDate
    ? "The due date is before the invoice date: check them both."
    : null;
};

export function DocumentDate({
  label,
  value,
  onValue,
}: {
  readonly label: string;
  readonly value: string;
  readonly onValue: (day: string) => void;
}) {
  const id = useId();
  return (
    <FieldBox id={id} label={label}>
      <Input id={id} type="date" value={value} onChange={(e) => onValue(e.target.value)} />
      <ClosedDateNote date={value} supplier />
      <NoPeriodNote dates={[value]} />
    </FieldBox>
  );
}

export const moneyColumn = <T,>(
  header: string,
  value: (row: T) => number,
  currency: (row: T) => PriceCurrency,
  more: Partial<Column<T>> = {},
): Column<T> => ({
  header,
  cell: (row) => moneyIn(value(row), currency(row)),
  numeric: true,
  sort: value,
  ...more,
});

/** A bill's line by its part: board by its size, as the supplier's paper has it. */
export const partColumn: Column<{
  readonly partId: number | null;
  readonly partNo: string | null;
}> = {
  header: "Part",
  cell: ({ partId, partNo }) => (
    <OneLine text={partNo ?? (partId === null ? null : String(partId))}>
      {partId !== null && (
        <PartLink partId={partId}>{boardSize(partNo) ?? partNo ?? partId}</PartLink>
      )}
    </OneLine>
  ),
  sort: (line) => line.partNo,
};

// ---- Tax ------------------------------------------------------------------------------------

/** The tax at one code: `value` "" is the code's rate on the goods and charges. */
export interface TaxRow {
  readonly key: number;
  readonly code: string;
  readonly value: string;
}

/**
 * The first row for a supplier: its own tax code. `old` is one it still carries that is retired or
 * has no rate: the row is left to fill in. Neither until the codes have loaded.
 */
const taxRowsFor = (
  code: string | null | undefined,
  codes: ReadonlyArray<ReferenceCode>,
): { readonly rows: ReadonlyArray<TaxRow>; readonly old: string | null } => {
  if (!code || codes.length === 0) return { rows: [], old: null };
  return rateOf(codes, code) === null
    ? { rows: [{ key: 0, code: "", value: "" }], old: code }
    : { rows: [{ key: 0, code, value: "" }], old: null };
};

/** A document's tax: what the supplier's own code comes to, until somebody changes it. */
export function useSupplierTax(code: string | null | undefined) {
  const codes = useTaxCodes();
  const [typed, set] = useState<ReadonlyArray<TaxRow> | null>(null);
  const usual = taxRowsFor(code, codes);
  const rows = typed ?? usual.rows;
  return {
    rows,
    set,
    typed: typed !== null,
    old: usual.old,
    total: (base: number) =>
      round2(rows.reduce((sum, row) => sum + (taxOf(row, base, codes) || 0), 0)),
    /** As the server takes it, or what is wrong: an old code's row untouched is never no tax. */
    toSave: (base: number) =>
      typed === null && usual.old !== null
        ? "Choose the tax on the supplier's document, or remove the tax line if it has none."
        : taxesToSave(rows, base, codes),
  };
}

export function SupplierTaxFields({
  tax,
  supplierCode,
  base,
  currency,
}: {
  readonly tax: ReturnType<typeof useSupplierTax>;
  readonly supplierCode: string | null;
  readonly base: number;
  readonly currency: PriceCurrency;
}) {
  return (
    <>
      {supplierCode && tax.old !== null && (
        <OldTaxCodeNote supplierCode={supplierCode} code={tax.old} />
      )}
      <TaxFields rows={tax.rows} onChange={tax.set} base={base} currency={currency} />
    </>
  );
}

/** Why the tax isn't filled in, and where to put it right for next time. */
function OldTaxCodeNote({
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
            <Choice
              value={row.code}
              onChange={(code) => set(row.key, { code })}
              options={[
                row.code !== "" && !codes.some((c) => c.code === row.code) && row.code,
                ...codes.map(
                  (c) => [c.code, c.description ? `${c.code} · ${c.description}` : c.code] as const,
                ),
              ]}
              placeholder="Tax code"
              className="w-64"
              aria-label={`Tax code, ${i + 1}`}
            />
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

// ---- Charges and credits --------------------------------------------------------------------

/** A charge, or what a credit note credits, as typed: its cost goes on a purchase order or a job. */
export interface CostLine {
  readonly key: number;
  readonly description: string;
  readonly value: string;
  readonly nominal: string;
  readonly for: "none" | "po" | "job";
  readonly forNo: string;
}

export const newCost = (): CostLine => ({
  key: rowKey(),
  description: "",
  value: "",
  nominal: "",
  for: "none",
  forNo: "",
});
export const forPo = (poNo: number) => ({ for: "po", forNo: String(poNo) }) as const;

export const isFilledIn = (line: CostLine) =>
  line.description.trim() !== "" || line.value.trim() !== "";

/** What it is for as the server takes it, or what is wrong with it. */
export const costForToSave = (
  line: CostLine,
): { readonly poNo?: number; readonly worksOrderNo?: number } | string => {
  if (line.for === "none") return {};
  const number = Number(line.forNo.trim());
  if (!Number.isInteger(number) || number <= 0) {
    return `Type the ${line.for === "po" ? "purchase order" : "job"} number the charge is for.`;
  }
  return line.for === "po" ? { poNo: number } : { worksOrderNo: number };
};

/** A charge's or credit's boxes, on one row. */
export function CostFields({
  kind,
  no,
  line,
  currency,
  before,
  isFor,
  onChange,
  onRemove,
}: {
  readonly kind: "charge" | "credit";
  /** Which of them it is, from 1. */
  readonly no: number;
  readonly line: CostLine;
  readonly currency: PriceCurrency;
  readonly before?: ReactNode;
  /** In place of the choice of purchase order or job. */
  readonly isFor?: ReactNode;
  readonly onChange: (patch: Partial<CostLine>) => void;
  readonly onRemove: () => void;
}) {
  const charge = kind === "charge";
  const Kind = charge ? "Charge" : "Credit";
  const name = `${kind} ${no}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {before}
      <Input
        aria-label={`${Kind} description, ${no}`}
        className="min-w-48 flex-1"
        maxLength={charge ? undefined : 200}
        placeholder={charge ? "e.g. Delivery, advice note 1234" : undefined}
        value={line.description}
        onChange={(e) => onChange({ description: e.target.value })}
      />
      <PriceInput
        twin={cadTwin(currency)}
        decimals={2}
        aria-label={`${Kind} value, ${no}`}
        className={charge ? "w-32 text-right" : "w-28 text-right"}
        inputMode="decimal"
        value={line.value}
        onChange={(e) => onChange({ value: e.target.value })}
      />
      <Input
        aria-label={`Expense account, ${name}`}
        className={charge ? "w-40" : "w-36"}
        autoComplete="off"
        maxLength={40}
        placeholder="Expense account"
        value={line.nominal}
        onChange={(e) => onChange({ nominal: e.target.value })}
      />
      {isFor ?? (
        <>
          <Choice
            value={line.for}
            onChange={(next) => onChange({ for: next, forNo: "" })}
            options={[
              ["none", "No PO or job"],
              ["po", "For PO"],
              ["job", "For job"],
            ]}
            className="w-36"
            aria-label={`What ${name} is for`}
          />
          {line.for !== "none" && (
            <Input
              reads="text"
              aria-label={`${line.for === "po" ? "PO" : "Job"} number, ${name}`}
              className="w-28"
              inputMode="numeric"
              autoComplete="off"
              value={line.forNo}
              onChange={(e) => onChange({ forNo: e.target.value })}
            />
          )}
        </>
      )}
      <Button variant="ghost" size="icon" aria-label={`Remove ${name}`} onClick={onRemove}>
        <Trash2Icon />
      </Button>
    </div>
  );
}
