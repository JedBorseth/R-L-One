import { useAtomValue } from "@effect/atom-react";
import { HOME_PRICE_CURRENCY, type IsoDate, type PriceCurrency } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, PlusIcon, Trash2Icon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Choice } from "@/components/choice";
import { CountedInput } from "@/components/counted-input";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { condensedTable } from "@/components/data-table/condensed";
import { FieldBox } from "@/components/field-box";
import { ClosedDateNote, NoPeriodNote } from "@/components/finance/closed-date";
import { PriceInput } from "@/components/price-input";
import { Button } from "@/components/ui/button";
import { afterPress } from "@/lib/after-press";
import { formatMoneyIn } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { invoiceTaxCodesAtom, priceUnitsAtom } from "@/rpc/invoices";
import { taxCodeLabel } from "./tax-codes";

/** What the dialogs that raise or correct an invoice or credit note are made of. */

/** A date box holds a whole date. */
export const isDay = (text: string): text is IsoDate => /^\d{4}-\d{2}-\d{2}$/.test(text);

/** The boxes among these that are filled in, without the spaces round them. */
export const filledIn = <K extends string>(boxes: Readonly<Record<K, string>>) =>
  Object.fromEntries(
    Object.entries<string>(boxes).flatMap(([name, text]) =>
      text.trim() === "" ? [] : [[name, text.trim()]],
    ),
  ) as Partial<Record<K, string>>;

export const useTaxCodes = () => AsyncResult.getOrElse(useAtomValue(invoiceTaxCodesAtom), () => []);
export const usePriceUnits = () => AsyncResult.getOrElse(useAtomValue(priceUnitsAtom), () => []);

/** Something to check, among the boxes. */
export const Caution = ({
  icon: Icon = AlertCircleIcon,
  children,
  ...box
}: { readonly icon?: typeof AlertCircleIcon } & ComponentProps<"div">) => (
  <div
    className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    {...box}
  >
    <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
    {children}
  </div>
);

/** What the parts below need of a form's field, as `form.Field` gives it. */
interface Box<T> {
  readonly state: { readonly value: T };
  readonly handleChange: (value: T) => void;
  readonly handleBlur: () => void;
}

/** A number box, with its Canadian twin when what it holds is money in another currency. */
export const NumberBox = ({
  currency = HOME_PRICE_CURRENCY,
  className = "w-24",
  ...input
}: { readonly currency?: PriceCurrency | undefined } & Omit<
  ComponentProps<typeof PriceInput>,
  "twin"
>) => (
  <PriceInput
    twin={cadTwin(currency)}
    type="number"
    inputMode="decimal"
    min={0}
    step="any"
    className={cn("h-8 text-right tabular", className)}
    {...input}
  />
);

/** What a number box holds: undefined when it is empty, NaN when it can't be read. */
export const numberIn = ({ target }: { readonly target: HTMLInputElement }) =>
  target.value === "" ? undefined : target.valueAsNumber;

/** A `NumberBox` of a form's field. */
export const NumberCell = ({
  field,
  label,
  onLeave,
  onTyped,
  className = "",
  ...input
}: {
  readonly field: Box<number | undefined>;
  readonly label: string;
  readonly onLeave?: () => void;
  readonly onTyped?: () => void;
} & Omit<ComponentProps<typeof NumberBox>, "value" | "onChange" | "onBlur">) => (
  <NumberBox
    aria-label={label}
    className={className}
    placeholder="0"
    value={field.state.value ?? ""}
    onBlur={() => {
      afterPress(field.handleBlur);
      onLeave?.();
    }}
    onChange={(e) => {
      field.handleChange(numberIn(e));
      onTyped?.();
    }}
    {...input}
  />
);

/** The box and heading classes of every table of lines to fill in; `headClass` pads its headings. */
export const LineTable = ({
  head,
  headClass,
  tableClass,
  className = "overflow-x-auto",
  children,
}: {
  readonly head: ReactNode;
  readonly headClass: string;
  readonly tableClass?: string;
  readonly className?: string;
  readonly children: ReactNode;
}) => (
  <div className={cn("rounded-lg border", className)}>
    <table data-many-lines="" className={cn("w-full text-sm", tableClass, condensedTable)}>
      <thead className="bg-muted/40 text-muted-foreground text-xs">
        <tr className={cn("[&>th]:h-8 [&>th]:font-medium", headClass)}>{head}</tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

/** Lines typed one by one: `children` draws a line's cells, up to its amount. */
export function TypedLines<Line>({
  field,
  blank,
  head,
  children,
}: {
  readonly field: {
    readonly state: { readonly value: ReadonlyArray<Line> };
    readonly pushValue: (line: Line) => void;
    readonly removeValue: (index: number) => unknown;
  };
  readonly blank: () => Line;
  readonly head: ReactNode;
  readonly children: (index: number) => ReactNode;
}) {
  const lines = field.state.value;
  return (
    <div>
      <div className="mb-2 text-sm font-medium">Lines</div>
      <LineTable
        headClass="[&>th]:px-2"
        head={
          <>
            {head}
            <th className="w-32 min-w-24 text-right">Amount</th>
            <th className="w-10" />
          </>
        }
      >
        {lines.map((_, i) => (
          <tr key={i} className="border-t align-top [&>td]:px-2 [&>td]:py-1.5">
            {children(i)}
            <td>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove line ${i + 1}`}
                disabled={lines.length === 1}
                onClick={() => field.removeValue(i)}
              >
                <Trash2Icon />
              </Button>
            </td>
          </tr>
        ))}
      </LineTable>
      <Button size="sm" variant="ghost" className="mt-2" onClick={() => field.pushValue(blank())}>
        <PlusIcon />
        Add line
      </Button>
    </div>
  );
}

export const DescriptionCell = ({
  field,
  n,
  placeholder,
}: {
  readonly field: Box<string>;
  readonly n: number;
  readonly placeholder: string;
}) => (
  <CountedInput
    aria-label={`Description, line ${n}`}
    className="h-8"
    placeholder={placeholder}
    maxLength={200}
    value={field.state.value}
    onBlur={() => afterPress(field.handleBlur)}
    onChange={(e) => field.handleChange(e.target.value)}
  />
);

/** The tax code of a line nobody chose one for: the one the document's customer or address has. */
export const DEFAULT_TAX = "default";
export const chosenTax = (line: { readonly taxCode: string }, defaultTax: string | null) =>
  line.taxCode === DEFAULT_TAX ? defaultTax : line.taxCode;

export function TaxCell({
  field,
  n,
  defaultTax,
}: {
  readonly field: Box<string>;
  readonly n: number;
  readonly defaultTax: string | null;
}) {
  const taxCodes = useTaxCodes();
  return (
    <Choice
      value={field.state.value}
      onChange={field.handleChange}
      options={[
        [DEFAULT_TAX, defaultTax ? taxCodeLabel(taxCodes, defaultTax) : "No tax"],
        ...taxCodes
          .filter((t) => t.active && t.code !== defaultTax)
          .map((t) => [t.code, taxCodeLabel(taxCodes, t.code)] as const),
      ]}
      size="sm"
      className="w-full"
      aria-label={`Tax code, line ${n}`}
    />
  );
}

/** Each is always offered, also before the units have loaded. */
export const withEach = <U extends { readonly code: string }>(units: ReadonlyArray<U>) =>
  units.some((u) => u.code === "EAC") ? units : [{ code: "EAC", description: "Each" }, ...units];

export const CustomerField = ({
  id,
  field,
  onPicked,
}: {
  readonly id: string;
  readonly field: Box<string>;
  readonly onPicked: () => void;
}) => (
  <FieldBox id={id} label="Customer">
    <CustomerPicker
      id={id}
      value={field.state.value || null}
      allowNone={false}
      placeholder="Choose a customer"
      customersOnly
      buyersOnly
      onChange={(code) => {
        field.handleChange(code ?? "");
        onPicked();
      }}
    />
  </FieldBox>
);

/** In place of the lines until there is a customer. */
export const chooseCustomerFirst = (
  <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
    Choose a customer to add lines. Their tax code and currency apply.
  </p>
);

/** What is wrong with a document's date, under its box. */
export const DayNotes = ({ day }: { readonly day: string }) => (
  <>
    <ClosedDateNote date={day} />
    <NoPeriodNote dates={[day]} />
  </>
);

/** The document's date; `field` is an `AppField`'s. */
export const DayField = ({
  field,
  label,
}: {
  readonly field: {
    readonly state: { readonly value: string };
    readonly TextField: (props: { label: string; type: string }) => ReactNode;
  };
  readonly label: string;
}) => (
  <div className="grid content-start gap-1.5">
    <field.TextField label={label} type="date" />
    <DayNotes day={field.state.value} />
  </div>
);

export const TotalRow = ({
  label,
  bold = false,
  className,
  testId,
  children,
}: {
  readonly label: ReactNode;
  readonly bold?: boolean;
  readonly className?: string;
  readonly testId?: string;
  readonly children: ReactNode;
}) => (
  <div className={cn("flex justify-between", bold && "font-medium", className)}>
    <dt className={bold ? undefined : "text-muted-foreground"}>{label}</dt>
    <dd className="tabular" data-testid={testId}>
      {children}
    </dd>
  </div>
);

/** The boxed totals under the lines; `children` are rows between the goods and the tax. */
export const Totals = ({
  currency,
  goods,
  tax,
  taxLabel = "Tax",
  total = goods + tax,
  totalLabel = "Credit total",
  totalNote,
  testId,
  className = "ml-auto max-w-64",
  children,
}: {
  readonly currency: PriceCurrency;
  readonly goods: number;
  readonly tax: number;
  readonly taxLabel?: ReactNode;
  readonly total?: number;
  readonly totalLabel?: string;
  readonly totalNote?: ReactNode;
  readonly testId: string;
  readonly className?: string;
  readonly children?: ReactNode;
}) => (
  <dl
    className={cn("bg-muted/40 grid w-full gap-1.5 rounded-lg border px-4 py-3 text-sm", className)}
  >
    <TotalRow label="Goods">{formatMoneyIn(goods, currency)}</TotalRow>
    {children}
    <TotalRow label={taxLabel}>{formatMoneyIn(tax, currency)}</TotalRow>
    <TotalRow bold className="border-t pt-1.5" label={totalLabel} testId={testId}>
      {formatMoneyIn(total, currency)}
      {totalNote}
    </TotalRow>
  </dl>
);
