import { useAtomValue } from "@effect/atom-react";
import type { JobSheet, JobSheetSupplierOrder } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type CSSProperties, Fragment, useState } from "react";
import { BrandLogo } from "@/components/app/brand";
import {
  type AddressLike,
  DocumentSkeleton,
  LABEL_PAGE,
  LABEL_PRINT_SCALE,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { BackToJob } from "@/components/production/job-sheet-print";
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
import { formatDate, formatInteger } from "@/lib/format";
import { sizeInches, sizeMm } from "@/lib/units";
import { companySettingsAtom } from "@/rpc/invoices";
import { jobSheetQuery } from "@/rpc/production";
import { sampleText } from "./job-sample";

/**
 * Pallet labels (load tags): one label per pallet of finished stock a job made,
 * with RL Packaging's logo, the customer and its PO, the job and order, the product and its
 * size, the quantity on the pallet and the date it was made. The pallet's quantity is what is on it now
 * (less anything despatched or issued since).
 *
 * Labels print on regular office printers (go-live questionnaire E6), one to a US Letter page:
 * the label is laid out at 4 x 6 inches, as on screen, and printed `LABEL_PRINT_SCALE` times
 * larger, so it fills the page.
 *
 * The top of the label is left blank: the floor folds it over and tucks it into the stack of
 * material, so the printed part hangs down the side of the pallet. No barcode: nothing on the
 * floor scans pallets yet (docs/departures.md).
 *
 * A blind label is for goods shipped without RL Packaging's name (a customer reselling them,
 * or shipping them on to its own customer): it leaves off RL Packaging's logo and its own
 * references (part, job and order numbers) and keeps the customer's.
 *
 * As OrderlineBOX's `printadd` does, a label can also print an address: RL Packaging's under
 * the logo (not on a blind label), or the customer's delivery address under its name. Labels
 * can be printed ahead of production too, from a number of labels and a pallet quantity, with
 * the last label carrying what is left of the job (OrderlineBOX's `nolabels`, `palletqty`).
 *
 * Two more of OrderlineBOX's options: a blank address (`blankadd`) leaves a ruled line under the
 * customer's name to write the delivery address in by hand, and a supplier label
 * (`supplierlabel`) is for a supplier making or shipping the job's goods (a step done outside,
 * or the whole item bought in) to put on its pallets: it names the supplier and RL Packaging's
 * purchase order, so goods in can match it. Both only add to the layout.
 */

/** The address a label prints, besides the logo: RL Packaging's or the customer's. */
export type LabelAddress = "company" | "customer";

/** What a label is for: a pallet booked to stock, or one labelled ahead of production. */
export interface LabelPallet {
  /** The booked pallet; null on a label printed ahead of production. */
  readonly palletId: number | null;
  readonly partNo: string;
  readonly quantity: number;
  /** When the pallet was made; null ahead of production (the floor writes it in). */
  readonly createdAt: Date | null;
}

/** "12 Main St, Abbotsford BC  V2T 1A1" on one line. */
const oneLine = (address: AddressLike) =>
  [
    ...address.lines.filter(Boolean),
    [[address.city, address.region].filter(Boolean).join(" "), address.postcode]
      .filter(Boolean)
      .join("  "),
  ]
    .filter(Boolean)
    .join(", ");

/** The blank flap at the top of a label that folds into the pallet (about 2.5 in on paper). */
const FOLD_FLAP = "h-[1.5in]";

export function PalletLabel({
  sheet,
  pallet,
  index,
  count,
  blind = false,
  address = null,
  companyAddress = null,
  blankAddress = false,
  supplier = null,
}: {
  readonly sheet: JobSheet;
  readonly pallet: LabelPallet;
  /** 1-based position of this pallet among the job's pallets. */
  readonly index: number;
  readonly count: number;
  /** Leave off RL Packaging's name and its own references. */
  readonly blind?: boolean;
  /** Print an address as well: RL Packaging's (not on a blind label) or the customer's. */
  readonly address?: LabelAddress | null;
  /** RL Packaging's address, for `address` "company". */
  readonly companyAddress?: AddressLike | null;
  /** Leave a ruled line to write the delivery address in, instead of printing one. */
  readonly blankAddress?: boolean;
  /** A supplier label: the supplier's purchase order the goods are made or bought on. */
  readonly supplier?: JobSheetSupplierOrder | null;
}) {
  const customerAddress = sheet.deliveryAddress ?? sheet.invoiceAddress;
  const dims = [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
  const hasSize = dims.some((d) => d > 0);
  // Whole bundles only: a part bundle would print a count nobody can check.
  const bundles =
    sheet.bundled && sheet.bundleQty > 0 && pallet.quantity % sheet.bundleQty === 0
      ? pallet.quantity / sheet.bundleQty
      : null;
  return (
    <article
      aria-label={
        pallet.palletId !== null
          ? `Pallet label ${pallet.palletId}`
          : `Pallet label ${index} of ${count}`
      }
      className="print-document bg-card text-card-foreground shadow-card flex h-[6in] w-[4in] shrink-0 flex-col overflow-hidden rounded-md text-[11px] leading-tight print:mx-auto print:rounded-none print:shadow-none print:[zoom:var(--label-scale)]"
      style={{ "--label-scale": LABEL_PRINT_SCALE } as CSSProperties}
    >
      <div
        aria-hidden
        className={`${FOLD_FLAP} text-muted-foreground flex shrink-0 items-end justify-center border-b border-dashed border-current pb-0.5 text-[8px] tracking-[0.12em] uppercase`}
      >
        Fold
      </div>
      {/* Big, bold type throughout: the label is read from across the floor, often through
          shrink wrap. */}
      <div className="flex min-h-0 flex-1 flex-col gap-1 px-[0.18in] pt-[0.12in] pb-[0.1in]">
        <header className="flex items-end justify-between border-b-2 border-foreground pb-1">
          {blind ? <span /> : <BrandLogo className="h-[0.4in]" />}
          <div className="text-right leading-none">
            <div className="text-[11px] font-bold tracking-[0.06em] uppercase">Pallet</div>
            <div className="text-4xl font-extrabold whitespace-nowrap tabular">
              {index} <span className="text-xl font-bold">of</span> {count}
            </div>
          </div>
        </header>
        {address === "company" && !blind && companyAddress && (
          <div className="truncate text-[10px] font-semibold">
            {[companyAddress.name, oneLine(companyAddress)].filter(Boolean).join(" · ")}
          </div>
        )}

        <section>
          {/* A blind label goes on to the customer's own customer: the name speaks for itself. */}
          {!blind && <Caption>Customer</Caption>}
          <div
            className={`${customerText(sheet.customerName ?? "Stock")} leading-[1.1] font-extrabold`}
          >
            {sheet.customerName ?? "Stock"}
          </div>
          {blankAddress ? (
            // One ruled line in the place of the "Deliver to" line, so the label keeps its room.
            <section
              aria-label="Delivery address to write in"
              className="border-foreground flex h-[0.22in] items-end border-b"
            >
              <span className="text-[10px] font-semibold uppercase">Deliver to</span>
            </section>
          ) : address === "customer" && customerAddress ? (
            <div className="line-clamp-2 text-sm font-semibold">
              {customerAddress.name !== sheet.customerName && <>{customerAddress.name}, </>}
              {oneLine(customerAddress)}
            </div>
          ) : (
            sheet.deliveryAddress &&
            sheet.deliveryAddress.name !== sheet.customerName && (
              <div className="truncate text-sm font-semibold">
                Deliver to {sheet.deliveryAddress.name}
              </div>
            )
          )}
        </section>

        <section>
          <Caption>Customer PO</Caption>
          <div className="truncate text-[26px] leading-[1.1] font-extrabold">
            {sheet.customerPo || "—"}
          </div>
        </section>

        {/* A supplier label fits its PO and supplier in by taking a fourth column. */}
        <section className={`grid gap-x-2 ${supplier ? "grid-cols-4" : "grid-cols-3"}`}>
          {!blind && <Field label="Job" value={String(sheet.woNo)} mono />}
          {!blind && <Field label="Item" value={pallet.partNo} mono />}
          {!blind && (
            <Field
              label="Order"
              value={
                sheet.orderNo !== null
                  ? `${sheet.orderNo}/${sheet.lineNo}`
                  : (sampleText(sheet.sample) ?? "Stock")
              }
              mono
            />
          )}
          {supplier && <Field label={blind ? "PO" : "R&L PO"} value={String(supplier.poNo)} mono />}
          {supplier && (
            <div className="col-span-2 min-w-0">
              <Field label="Supplier" value={supplier.supplierName} />
            </div>
          )}
          <Field label="Customer ref" value={sheet.customerRef || "—"} />
          {/* Ahead of production the floor writes the date in. */}
          <Field label="Made" value={pallet.createdAt ? formatDate(pallet.createdAt) : " "} />
        </section>

        {/* What is on the pallet and how many, centred: what receiving checks first. */}
        <section className="border-foreground mt-auto divide-foreground divide-y-2 rounded-sm border-[3px] text-center">
          <div className="px-1 pt-0.5 pb-1">
            <div
              className={`${productText(sheet.description || sheet.partNo)} leading-[1.1] font-extrabold`}
            >
              {sheet.description || sheet.partNo}
            </div>
            {/* Millimetres beside the inches, or under them when a long size fills the line. */}
            {hasSize && (
              <div className="flex flex-wrap items-baseline justify-center gap-x-2 leading-tight tabular">
                <span className="text-2xl font-extrabold">{sizeInches(dims)}</span>
                <span className="text-sm font-semibold">{sizeMm(dims)}</span>
              </div>
            )}
          </div>
          <div className="px-1 pt-0.5 pb-1">
            <div className="text-[11px] font-bold tracking-[0.06em] uppercase">
              Quantity on pallet
            </div>
            <div className="text-6xl leading-none font-extrabold tabular">
              {formatInteger(pallet.quantity)}
            </div>
            {bundles !== null && (
              <div className="text-[15px] leading-tight font-bold tabular">
                {formatInteger(bundles)} {bundles === 1 ? "bundle" : "bundles"} of{" "}
                {formatInteger(sheet.bundleQty)}
              </div>
            )}
          </div>
        </section>
      </div>
    </article>
  );
}

/** The customer on one line where it fits; a long name drops a size and may take two. */
const customerText = (name: string) =>
  name.length <= 22 ? "text-[26px]" : name.length <= 30 ? "text-[21px]" : "line-clamp-2 text-lg";

/** The product on one line where it fits; a long name drops a size and may take two. */
const productText = (name: string) =>
  name.length <= 20 ? "text-[26px]" : name.length <= 28 ? "text-xl" : "line-clamp-2 text-base";

function Caption({ children }: { readonly children: string }) {
  return <div className="text-[11px] font-bold tracking-[0.06em] uppercase">{children}</div>;
}

function Field({
  label,
  value,
  mono,
}: {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-semibold uppercase">{label}</div>
      <div className={`truncate text-sm font-bold ${mono ? "font-mono" : ""}`}>{value}</div>
    </div>
  );
}

/**
 * Labels for `pallets`, `copies` of each, one per printed page, numbered among `all` (the
 * job's pallets, or the run printed ahead of production).
 */
export function PalletLabels({
  sheet,
  pallets,
  all,
  copies,
  blind = false,
  address = null,
  companyAddress = null,
  blankAddress = false,
  supplier = null,
}: {
  readonly sheet: JobSheet;
  readonly pallets: ReadonlyArray<LabelPallet>;
  readonly all: ReadonlyArray<LabelPallet>;
  readonly copies: number;
  readonly blind?: boolean;
  readonly address?: LabelAddress | null;
  readonly companyAddress?: AddressLike | null;
  readonly blankAddress?: boolean;
  readonly supplier?: JobSheetSupplierOrder | null;
}) {
  const labels = pallets.flatMap((p) =>
    Array.from({ length: copies }, (_, copy) => ({ pallet: p, copy })),
  );
  return (
    <div className="flex flex-wrap justify-center gap-4 print:block">
      {labels.map(({ pallet, copy }, i) => (
        <Fragment key={`${pallet.palletId ?? `ahead-${i}`}-${copy}`}>
          <PalletLabel
            sheet={sheet}
            pallet={pallet}
            index={all.indexOf(pallet) + 1}
            count={all.length}
            blind={blind}
            address={address}
            companyAddress={companyAddress}
            blankAddress={blankAddress}
            supplier={supplier}
          />
          {i < labels.length - 1 && <div className="print-page-break hidden print:block" />}
        </Fragment>
      ))}
    </div>
  );
}

/** Copies of each label, at most. */
export const MAX_COPIES = 4;

/** Labels printed ahead of production in one run, at most (OrderlineBOX crashed at 100). */
export const MAX_AHEAD_LABELS = 99;

/** The options a label run is printed with (kept in the page's link). */
export interface LabelOptions {
  readonly blind: boolean;
  /** Print ahead of production, from a number of labels and a pallet quantity. */
  readonly ahead: boolean;
  readonly address: LabelAddress | null;
  /** A ruled line for the delivery address, written in by hand (OrderlineBOX's `blankadd`). */
  readonly blankAddress: boolean;
  /** A supplier label for this purchase order (OrderlineBOX's `supplierlabel`); null for none. */
  readonly supplierPo: number | null;
}

/**
 * Labels ahead of production: `count` pallets of `perPallet`, the last carrying `last`
 * (what is left of the job when it is less than a full pallet).
 */
export const aheadPallets = (
  partNo: string,
  count: number,
  perPallet: number,
  last: number,
): ReadonlyArray<LabelPallet> =>
  Array.from({ length: count }, (_, i) => ({
    palletId: null,
    partNo,
    quantity: i === count - 1 ? last : perPallet,
    createdAt: null,
  }));

/** The default run ahead of production: full pallets of the spec's quantity and the rest. */
export const aheadDefaults = (quantity: number, palletQty: number) => {
  const perPallet = palletQty > 0 ? Math.min(palletQty, quantity) : quantity;
  const count = Math.min(MAX_AHEAD_LABELS, Math.max(1, Math.ceil(quantity / perPallet)));
  const rest = quantity - (count - 1) * perPallet;
  return { count, perPallet, last: rest > 0 && rest <= perPallet ? rest : perPallet };
};

/** A typed whole number from 1 to `max`, else null: nothing is printed on a guess. */
const wholeOrNull = (text: string, max: number) => {
  const n = Number(text.trim());
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
};

/** The most boxes one pallet label counts. */
const MAX_ON_PALLET = 10_000_000;

const wholeNumber = (text: string, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.trunc(Number(text)) || min));

/**
 * The pallet label page for one job: label the pallets it booked to stock (those with stock
 * on them, by default all of them, or the ones a booking made), or print labels ahead of
 * production; how many copies of each, which address; then one label a letter page.
 */
export function PalletLabelsPrint({
  woNo,
  options,
  palletIds,
  onOptionsChange,
}: {
  readonly woNo: number;
  readonly options: LabelOptions;
  /** Label only these pallets (a booking's); null for every pallet with stock on it. */
  readonly palletIds: ReadonlyArray<number> | null;
  readonly onOptionsChange: (options: LabelOptions) => void;
}) {
  const result = useAtomValue(jobSheetQuery(woNo));
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  const back = <BackToJob woNo={woNo} />;
  const title = `Pallet labels for job ${woNo}`;
  const [excluded, setExcluded] = useState<ReadonlySet<number> | null>(null);
  // Null until someone changes it: the item's labels per pallet, else one.
  const [chosenCopies, setCopies] = useState<number | null>(null);
  const [ahead, setAhead] = useState<{ count: string; perPallet: string; last: string } | null>(
    null,
  );

  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={[`Job ${woNo} was not found.`]} />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const sheet = result.value;
  const copies = chosenCopies ?? Math.min(MAX_COPIES, Math.max(1, sheet.packing.labelsPerPallet));
  const companyAddress: AddressLike | null = company
    ? {
        name: company.name,
        lines: company.addressLines,
        city: company.city,
        region: company.region,
        postcode: company.postcode,
      }
    : null;
  const onHand = sheet.pallets.filter((p) => p.quantity > 0);
  // A booking's pallets are picked; the others start unticked.
  const skipped =
    excluded ??
    new Set(
      palletIds === null
        ? []
        : onHand.filter((p) => !palletIds.includes(p.palletId)).map((p) => p.palletId),
    );
  const toggle = (id: number, on: boolean) => {
    const next = new Set(skipped);
    if (on) next.delete(id);
    else next.add(id);
    setExcluded(next);
  };

  const defaults = aheadDefaults(sheet.quantity, sheet.palletQty);
  const run = ahead ?? {
    count: String(defaults.count),
    perPallet: String(defaults.perPallet),
    last: String(defaults.last),
  };
  const aheadCount = wholeOrNull(run.count, MAX_AHEAD_LABELS);
  const aheadQty = wholeOrNull(run.perPallet, MAX_ON_PALLET);
  const aheadLast = run.last.trim() === "" ? aheadQty : wholeOrNull(run.last, MAX_ON_PALLET);
  const aheadProblem =
    aheadCount === null
      ? `Labels: a whole number from 1 to ${MAX_AHEAD_LABELS}. Print more in another run.`
      : aheadQty === null
        ? "Pallet quantity: a whole number above 0."
        : aheadLast === null
          ? "Last pallet: a whole number above 0, or blank for a full one."
          : null;
  const aheadRun =
    options.ahead && aheadCount !== null && aheadQty !== null && aheadLast !== null
      ? aheadPallets(sheet.partNo, aheadCount, aheadQty, aheadLast)
      : [];

  const all = options.ahead ? aheadRun : sheet.pallets;
  const chosen = options.ahead ? aheadRun : onHand.filter((p) => !skipped.has(p.palletId));
  const printable = options.ahead || onHand.length > 0;
  const set = (patch: Partial<LabelOptions>) => onOptionsChange({ ...options, ...patch });
  const supplier = sheet.supplierOrders.find((o) => o.poNo === options.supplierPo) ?? null;

  return (
    <PrintShell
      title={title}
      back={back}
      page={LABEL_PAGE}
      actions={
        printable && (
          <>
            <Label className="text-sm font-normal">
              <Checkbox
                checked={options.blind}
                onCheckedChange={(v) =>
                  set({
                    blind: v === true,
                    // RL Packaging's address would give the name away.
                    ...(v === true && options.address === "company" ? { address: null } : {}),
                  })
                }
              />
              Blind (no RL Packaging)
            </Label>
            <Label className="text-sm font-normal">
              Address
              <Select
                value={options.address ?? "none"}
                onValueChange={(v) =>
                  set({ address: v === "company" || v === "customer" ? v : null })
                }
              >
                <SelectTrigger aria-label="Address" className="h-8 w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No address</SelectItem>
                  {!options.blind && <SelectItem value="company">Company address</SelectItem>}
                  {!options.blankAddress && (
                    <SelectItem value="customer">Customer address</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </Label>
            <Label className="text-sm font-normal">
              <Checkbox
                checked={options.blankAddress}
                onCheckedChange={(v) =>
                  set({
                    blankAddress: v === true,
                    // The line takes the place of the customer's printed address.
                    ...(v === true && options.address === "customer" ? { address: null } : {}),
                  })
                }
              />
              Blank address
            </Label>
            {sheet.supplierOrders.length > 0 && (
              <Label className="text-sm font-normal">
                Supplier label
                <Select
                  value={supplier ? String(supplier.poNo) : "none"}
                  onValueChange={(v) => set({ supplierPo: v === "none" ? null : Number(v) })}
                >
                  <SelectTrigger aria-label="Supplier label" className="h-8 w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not a supplier label</SelectItem>
                    {sheet.supplierOrders.map((o) => (
                      <SelectItem key={o.poNo} value={String(o.poNo)}>
                        PO {o.poNo} · {o.supplierName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Label>
            )}
            <Label className="text-sm font-normal">
              Copies of each
              <Input
                type="number"
                min={1}
                max={MAX_COPIES}
                value={copies}
                onChange={(e) => setCopies(wholeNumber(e.target.value, 1, MAX_COPIES))}
                className="w-16"
              />
            </Label>
            <PrintButton
              disabled={chosen.length === 0}
              label={
                chosen.length * copies === 1
                  ? "Print 1 label"
                  : `Print ${chosen.length * copies} labels`
              }
            />
          </>
        )
      }
    >
      {options.ahead ? (
        <fieldset className="bg-card shadow-card flex flex-wrap items-end gap-4 rounded-xl p-4 print:hidden">
          <legend className="sr-only">Labels ahead of production</legend>
          <Label className="grid gap-1.5 text-sm font-normal">
            Labels
            <Input
              type="number"
              min={1}
              max={MAX_AHEAD_LABELS}
              value={run.count}
              aria-invalid={aheadCount === null || undefined}
              onChange={(e) => setAhead({ ...run, count: e.target.value })}
              className="w-24 tabular"
            />
          </Label>
          <Label className="grid gap-1.5 text-sm font-normal">
            Pallet quantity
            <Input
              type="number"
              min={1}
              value={run.perPallet}
              aria-invalid={aheadQty === null || undefined}
              onChange={(e) => setAhead({ ...run, perPallet: e.target.value })}
              className="w-28 tabular"
            />
          </Label>
          <Label className="grid gap-1.5 text-sm font-normal">
            Last pallet
            <Input
              type="number"
              min={1}
              value={run.last}
              aria-invalid={(aheadQty !== null && aheadLast === null) || undefined}
              onChange={(e) => setAhead({ ...run, last: e.target.value })}
              className="w-28 tabular"
            />
          </Label>
          {aheadCount !== null && aheadQty !== null && aheadLast !== null ? (
            <span className="text-muted-foreground pb-2 text-sm tabular">
              {formatInteger((aheadCount - 1) * aheadQty + aheadLast)} of{" "}
              {formatInteger(sheet.quantity)} on the job
            </span>
          ) : (
            <span role="alert" className="text-critical-ink pb-2 text-sm">
              {aheadProblem}
            </span>
          )}
          {onHand.length > 0 && (
            <button
              type="button"
              className="text-primary ml-auto pb-2 text-sm underline-offset-4 hover:underline"
              onClick={() => set({ ahead: false })}
            >
              Label booked pallets instead
            </button>
          )}
        </fieldset>
      ) : onHand.length === 0 ? (
        <PrintNotice
          title="Nothing to print"
          reasons={[
            sheet.pallets.length === 0
              ? `Job ${woNo} has not put any stock on pallets yet. Book it to stock first, or print labels ahead of production.`
              : `Every pallet job ${woNo} made has been shipped or used.`,
          ]}
        />
      ) : (
        <fieldset className="bg-card shadow-card rounded-xl p-4 print:hidden">
          <legend className="sr-only">Pallets to label</legend>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {onHand.map((p) => (
              <li key={p.palletId}>
                <Label className="font-normal">
                  <Checkbox
                    checked={!skipped.has(p.palletId)}
                    onCheckedChange={(v) => toggle(p.palletId, v === true)}
                  />
                  Pallet {p.palletId}
                  <span className="text-muted-foreground tabular">{formatInteger(p.quantity)}</span>
                </Label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      {!options.ahead && (
        <div className="flex justify-center print:hidden">
          <button
            type="button"
            className="text-primary text-sm underline-offset-4 hover:underline"
            onClick={() => set({ ahead: true })}
          >
            Print labels ahead of production
          </button>
        </div>
      )}
      {printable && (
        <PalletLabels
          sheet={sheet}
          pallets={chosen}
          all={all}
          copies={copies}
          blind={options.blind}
          address={options.address}
          companyAddress={companyAddress}
          blankAddress={options.blankAddress}
          supplier={supplier}
        />
      )}
    </PrintShell>
  );
}
