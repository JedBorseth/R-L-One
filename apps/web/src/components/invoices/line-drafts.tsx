import type { InvoiceDetail, InvoiceLine, PriceCurrency, ReferenceCode } from "@rl-one/domain";
import { type ReactNode, useState } from "react";
import { fillColumn, OneLine } from "@/components/one-line";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatMoneyIn, formatRate } from "@/lib/format";
import { LineTable, NumberBox } from "./document-form";
import { IncomeAccountSelect, useIncomeAccounts } from "./income-account";
import { taxCodeLabel } from "./tax-codes";

/** The lines of an invoice being edited before it is issued, or amended after. */

/** A line's boxes, each as it is typed. */
export interface LineDraft {
  quantity: string;
  price: string;
  priceUnitCode: string;
  taxCode: string;
  costPrice: string;
  customerPo: string;
  spaceBefore: boolean;
  /** "" = no account (a line raised before there were accounts). */
  incomeAccount: string;
}

export const NO_TAX = "__none__";

const draftOf = (line: InvoiceLine): LineDraft => ({
  quantity: String(line.quantity),
  price: String(line.price ?? ""),
  priceUnitCode: line.priceUnitCode,
  taxCode: line.taxCode ?? NO_TAX,
  costPrice: String(line.costPrice ?? ""),
  customerPo: line.customerPo,
  spaceBefore: line.spaceBefore,
  incomeAccount: line.incomeAccount ?? "",
});

/** The invoice's PO, notes and lines as they are typed, and whether any has changed. */
export function useInvoiceDraft(invoice: InvoiceDetail) {
  const [customerPo, setCustomerPo] = useState(invoice.customerPo);
  const [narrative, setNarrative] = useState(invoice.narrative);
  const [opened] = useState<Record<number, LineDraft>>(() =>
    Object.fromEntries(invoice.lines.map((line) => [line.id, draftOf(line)])),
  );
  const [lines, setLines] = useState(opened);
  return {
    customerPo,
    setCustomerPo,
    narrative,
    setNarrative,
    draft: (line: InvoiceLine) => lines[line.id]!,
    setLine: (id: number, change: Partial<LineDraft>) =>
      setLines((current) => ({ ...current, [id]: { ...current[id]!, ...change } })),
    changed:
      customerPo !== invoice.customerPo ||
      narrative !== invoice.narrative ||
      JSON.stringify(lines) !== JSON.stringify(opened),
    /** What to save of the PO and notes. */
    header: {
      ...(customerPo.trim() !== invoice.customerPo ? { customerPo: customerPo.trim() } : {}),
      ...(narrative.trim() !== invoice.narrative ? { narrative: narrative.trim() } : {}),
    },
  };
}

/** A box's number; NaN while it is blank or can't be read. */
export const readNumber = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));

/** The box holds no number a document can have. */
export const unusable = (text: string) => {
  const value = readNumber(text);
  return !Number.isFinite(value) || value < 0;
};

/** What to save of a line: what changed, or null when nothing did. */
export const lineChange = (line: InvoiceLine, draft: LineDraft) => {
  const quantity = Number(draft.quantity);
  const price = Number(draft.price);
  const costPrice = Number(draft.costPrice);
  const customerPo = draft.customerPo.trim();
  const { priceUnitCode, taxCode, spaceBefore, incomeAccount } = draft;
  const change = {
    invoiceLineId: line.id,
    ...(quantity !== line.quantity ? { quantity } : {}),
    ...(price !== line.price ? { price } : {}),
    ...(priceUnitCode !== line.priceUnitCode ? { priceUnitCode } : {}),
    ...(taxCode !== (line.taxCode ?? NO_TAX) && taxCode !== NO_TAX ? { taxCode } : {}),
    ...(line.costPrice !== null && costPrice !== line.costPrice ? { costPrice } : {}),
    ...(customerPo !== line.customerPo ? { customerPo } : {}),
    ...(spaceBefore !== line.spaceBefore ? { spaceBefore } : {}),
    ...(incomeAccount !== "" && incomeAccount !== (line.incomeAccount ?? "")
      ? { incomeAccount }
      : {}),
  };
  return Object.keys(change).length > 1 ? change : null;
};

/** The table's first headings, and the rest of them. */
export const DraftTable = ({
  tableClass,
  className,
  head,
  children,
}: {
  readonly tableClass: string;
  readonly className: string;
  readonly head: ReactNode;
  readonly children: ReactNode;
}) => (
  <LineTable
    headClass="sm:[&>th]:whitespace-nowrap [&>th]:px-2"
    tableClass={tableClass}
    className={`${className} overflow-auto`}
    head={
      <>
        <th className="text-right">Line</th>
        <th className="text-left">Item</th>
        <th className={`${fillColumn} text-left`}>Description</th>
        {head}
      </>
    }
  >
    {children}
  </LineTable>
);

export const DraftRow = ({ children }: { readonly children: ReactNode }) => (
  <tr className="border-t [&>td]:px-2 [&>td]:py-1.5">{children}</tr>
);

/** What a line is: its number, item and description. */
export const LineFacts = ({
  line,
  kind,
}: {
  readonly line: InvoiceLine;
  readonly kind?: string | false;
}) => (
  <>
    <td className="text-muted-foreground text-right tabular">{line.lineNo}</td>
    <td className="text-muted-foreground">
      <OneLine className="max-w-40">
        {[line.partNo, line.isCharge && "Charge", kind].filter(Boolean).join(" · ")}
      </OneLine>
    </td>
    <td>
      <OneLine fill>{line.description}</OneLine>
    </td>
  </>
);

/** One box of a line; `name` is the line's, as its label says it: "line 2", "new line 1". */
interface Cell {
  readonly name: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

export function AccountCell({ name, value, onChange }: Cell) {
  return (
    <td>
      <IncomeAccountSelect
        className="h-8 w-44 text-xs"
        label={`Income account, ${name}`}
        accounts={useIncomeAccounts()}
        value={value}
        onChange={onChange}
      />
    </td>
  );
}

/** A quantity, price or cost; a price in another currency (`currency`) has its Canadian twin. */
export const NumberInCell = ({
  box,
  name,
  onChange,
  ...input
}: Cell & {
  readonly box: string;
  readonly currency?: PriceCurrency;
  readonly className?: string;
  readonly disabled?: boolean;
}) => (
  <NumberBox
    aria-label={`${box}, ${name}`}
    className="w-24"
    onChange={(e) => onChange(e.target.value)}
    {...input}
  />
);

export const PoCell = ({ name, value, onChange }: Cell) => (
  <td>
    <Input
      aria-label={`PO, ${name}`}
      className="h-8 w-32"
      maxLength={60}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  </td>
);

/** The tax code of a line; its own stays offered when it is retired or not listed. */
export const LineTaxCell = ({
  line,
  name,
  value,
  onChange,
  taxCodes,
  disabled = false,
  withRate = false,
}: Cell & {
  readonly line: InvoiceLine;
  readonly taxCodes: ReadonlyArray<ReferenceCode>;
  readonly disabled?: boolean;
  /** A code that is not listed shows the rate it was billed at, and comes last. */
  readonly withRate?: boolean;
}) => {
  const unlisted = line.taxCode !== null && !taxCodes.some((t) => t.code === line.taxCode) && (
    <SelectItem value={line.taxCode}>
      {line.taxCode}
      {withRate && ` · ${formatRate(line.taxRatePct)}%`}
    </SelectItem>
  );
  return (
    <td>
      <Select value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger aria-label={`Tax code, ${name}`} size="sm" className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {line.taxCode === null && (
            <SelectItem value={NO_TAX} disabled>
              No tax code
            </SelectItem>
          )}
          {!withRate && unlisted}
          {taxCodes
            .filter((t) => t.active || t.code === line.taxCode)
            .map((t) => (
              <SelectItem key={t.code} value={t.code}>
                {taxCodeLabel(taxCodes, t.code)}
              </SelectItem>
            ))}
          {withRate && unlisted}
        </SelectContent>
      </Select>
    </td>
  );
};

/** A deposit the invoice takes off, among its lines to change: RL One works the amount out. */
export const DepositRow = ({
  line,
  columns,
  currency,
}: {
  readonly line: InvoiceLine;
  /** How many columns the table has. */
  readonly columns: number;
  readonly currency: PriceCurrency;
}) => (
  <DraftRow>
    <td colSpan={columns - 1}>
      {line.description}
      <span className="text-muted-foreground ml-2 text-xs">Worked out from the deposit</span>
    </td>
    <td className="text-right tabular">{formatMoneyIn(line.goodsValue, currency)}</td>
  </DraftRow>
);
