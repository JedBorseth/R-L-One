import { useAtomValue } from "@effect/atom-react";
import type { JobSheet, WorksOrderPallet } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type CSSProperties, Fragment, useState } from "react";
import { BrandLogo } from "@/components/app/brand";
import {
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
import { formatDate, formatInteger } from "@/lib/format";
import { sizeInches, sizeMm } from "@/lib/units";
import { jobSheetQuery } from "@/rpc/production";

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
 * floor scans pallets yet (docs/orderline-departures.md).
 *
 * A blind label is for goods shipped without RL Packaging's name (a customer reselling them,
 * or shipping them on to its own customer): it leaves off RL Packaging's logo and its own
 * references (part, job and order numbers) and keeps the customer's.
 */

/** The blank flap at the top of a label that folds into the pallet (about 2.5 in on paper). */
const FOLD_FLAP = "h-[1.5in]";

export function PalletLabel({
  sheet,
  pallet,
  index,
  count,
  blind = false,
}: {
  readonly sheet: JobSheet;
  readonly pallet: WorksOrderPallet;
  /** 1-based position of this pallet among the job's pallets. */
  readonly index: number;
  readonly count: number;
  /** Leave off RL Packaging's name and its own references. */
  readonly blind?: boolean;
}) {
  const dims = [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
  const hasSize = dims.some((d) => d > 0);
  // Whole bundles only: a part bundle would print a count nobody can check.
  const bundles =
    sheet.bundled && sheet.bundleQty > 0 && pallet.quantity % sheet.bundleQty === 0
      ? pallet.quantity / sheet.bundleQty
      : null;
  return (
    <article
      aria-label={`Pallet label ${pallet.palletId}`}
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

        <section>
          {/* A blind label goes on to the customer's own customer: the name speaks for itself. */}
          {!blind && <Caption>Customer</Caption>}
          <div
            className={`${customerText(sheet.customerName ?? "Stock")} leading-[1.1] font-extrabold`}
          >
            {sheet.customerName ?? "Stock"}
          </div>
          {sheet.deliveryAddress && sheet.deliveryAddress.name !== sheet.customerName && (
            <div className="truncate text-sm font-semibold">
              Deliver to {sheet.deliveryAddress.name}
            </div>
          )}
        </section>

        <section>
          <Caption>Customer PO</Caption>
          <div className="truncate text-[26px] leading-[1.1] font-extrabold">
            {sheet.customerPo || "—"}
          </div>
        </section>

        <section className="grid grid-cols-3 gap-x-2">
          {!blind && <Field label="Job" value={String(sheet.woNo)} mono />}
          {!blind && <Field label="Item" value={pallet.partNo} mono />}
          {!blind && (
            <Field
              label="Order"
              value={sheet.orderNo !== null ? `${sheet.orderNo}/${sheet.lineNo}` : "Stock"}
              mono
            />
          )}
          <Field label="Customer ref" value={sheet.customerRef || "—"} />
          <Field label="Made" value={formatDate(pallet.createdAt)} />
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

/** Labels for `pallets`, `copies` of each, one per printed page. */
export function PalletLabels({
  sheet,
  pallets,
  copies,
  blind = false,
}: {
  readonly sheet: JobSheet;
  readonly pallets: ReadonlyArray<WorksOrderPallet>;
  readonly copies: number;
  readonly blind?: boolean;
}) {
  const all = sheet.pallets;
  const labels = pallets.flatMap((p) =>
    Array.from({ length: copies }, (_, copy) => ({ pallet: p, copy })),
  );
  return (
    <div className="flex flex-wrap justify-center gap-4 print:block">
      {labels.map(({ pallet, copy }, i) => (
        <Fragment key={`${pallet.palletId}-${copy}`}>
          <PalletLabel
            sheet={sheet}
            pallet={pallet}
            index={all.findIndex((p) => p.palletId === pallet.palletId) + 1}
            count={all.length}
            blind={blind}
          />
          {i < labels.length - 1 && <div className="print-page-break hidden print:block" />}
        </Fragment>
      ))}
    </div>
  );
}

/** Copies of each label, at most. */
export const MAX_COPIES = 4;

/**
 * The pallet label page for one job: pick the pallets (those with stock on them, by default
 * all of them) and how many copies of each, then print one label a letter page.
 */
export function PalletLabelsPrint({
  woNo,
  blind,
  onBlindChange,
}: {
  readonly woNo: number;
  readonly blind: boolean;
  readonly onBlindChange: (blind: boolean) => void;
}) {
  const result = useAtomValue(jobSheetQuery(woNo));
  const back = <BackToJob woNo={woNo} />;
  const title = `Pallet labels for job ${woNo}`;
  const [excluded, setExcluded] = useState<ReadonlySet<number>>(() => new Set());
  // Null until someone changes it: the item's labels per pallet, else one.
  const [chosenCopies, setCopies] = useState<number | null>(null);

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
  const onHand = sheet.pallets.filter((p) => p.quantity > 0);
  const chosen = onHand.filter((p) => !excluded.has(p.palletId));
  const toggle = (id: number, on: boolean) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <PrintShell
      title={title}
      back={back}
      page={LABEL_PAGE}
      actions={
        onHand.length > 0 && (
          <>
            <Label className="text-sm font-normal">
              <Checkbox checked={blind} onCheckedChange={(v) => onBlindChange(v === true)} />
              Blind (no RL Packaging)
            </Label>
            <Label className="text-sm font-normal">
              Copies of each
              <Input
                type="number"
                min={1}
                max={MAX_COPIES}
                value={copies}
                onChange={(e) =>
                  setCopies(
                    Math.min(MAX_COPIES, Math.max(1, Math.trunc(Number(e.target.value)) || 1)),
                  )
                }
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
      {onHand.length === 0 ? (
        <PrintNotice
          title="Nothing to print"
          reasons={[
            sheet.pallets.length === 0
              ? `Job ${woNo} has not put any stock on pallets yet. Book it to stock first.`
              : `Every pallet job ${woNo} made has been shipped or used.`,
          ]}
        />
      ) : (
        <>
          <fieldset className="bg-card shadow-card rounded-xl p-4 print:hidden">
            <legend className="sr-only">Pallets to label</legend>
            <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {onHand.map((p) => (
                <li key={p.palletId}>
                  <Label className="font-normal">
                    <Checkbox
                      checked={!excluded.has(p.palletId)}
                      onCheckedChange={(v) => toggle(p.palletId, v === true)}
                    />
                    Pallet {p.palletId}
                    <span className="text-muted-foreground tabular">
                      {formatInteger(p.quantity)}
                    </span>
                  </Label>
                </li>
              ))}
            </ul>
          </fieldset>
          <PalletLabels sheet={sheet} pallets={chosen} copies={copies} blind={blind} />
        </>
      )}
    </PrintShell>
  );
}
