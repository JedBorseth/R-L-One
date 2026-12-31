import { useAtomValue } from "@effect/atom-react";
import type { CompanySettings, JobSheet } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useMemo, useState } from "react";
import { DownloadPdf, PdfFrame, usePdf, usePdfFrame } from "@/components/pdf/kit/print-view";
import {
  type AddressLike,
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { BackToFloor, BackToJob } from "@/components/production/job-sheet-print";
import {
  aheadDefaults,
  aheadPallets,
  type LabelOptions,
  MAX_AHEAD_LABELS,
  MAX_COPIES,
} from "@/components/production/pallet-label-run";
import { makePalletLabelsPdf } from "@/components/production/production-pdf";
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
import { formatInteger } from "@/lib/format";
import { companySettingsAtom } from "@/rpc/invoices";
import { jobSheetQuery } from "@/rpc/production";

/** A whole number from 1 to `max` typed in a box; null for anything else. */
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
  floor = false,
  onOptionsChange,
}: {
  readonly woNo: number;
  readonly options: LabelOptions;
  /** Label only these pallets (a booking's); null for every pallet with stock on it. */
  readonly palletIds: ReadonlyArray<number> | null;
  /** Opened from a machine's tablet: goes back to the machine. */
  readonly floor?: boolean;
  readonly onOptionsChange: (options: LabelOptions) => void;
}) {
  const result = useAtomValue(jobSheetQuery(woNo));
  const companyResult = useAtomValue(companySettingsAtom);
  const back = floor ? <BackToFloor /> : <BackToJob woNo={woNo} />;
  const title = `Pallet labels for job ${woNo}`;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={[`Job ${woNo} was not found.`]} />
      </PrintShell>
    );
  }
  // RL Packaging's address prints on a label: the labels wait for it (a failed load prints none).
  if (!AsyncResult.isSuccess(result) || AsyncResult.isInitial(companyResult)) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  return (
    <LoadedLabels
      sheet={result.value}
      company={AsyncResult.isSuccess(companyResult) ? companyResult.value : null}
      title={title}
      back={back}
      options={options}
      palletIds={palletIds}
      onOptionsChange={onOptionsChange}
    />
  );
}

function LoadedLabels({
  sheet,
  company,
  title,
  back,
  options,
  palletIds,
  onOptionsChange,
}: {
  readonly sheet: JobSheet;
  readonly company: CompanySettings | null;
  readonly title: string;
  readonly back: ReactNode;
  readonly options: LabelOptions;
  readonly palletIds: ReadonlyArray<number> | null;
  readonly onOptionsChange: (options: LabelOptions) => void;
}) {
  const woNo = sheet.woNo;
  const [excluded, setExcluded] = useState<ReadonlySet<number> | null>(null);
  // Null until someone changes it: the item's labels per pallet, else one.
  const [chosenCopies, setCopies] = useState<number | null>(null);
  const [ahead, setAhead] = useState<{ count: string; perPallet: string; last: string } | null>(
    null,
  );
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
  // Its number, for Move a pallet to scan.
  const pallets = useMemo(
    () => sheet.pallets.map((p) => ({ ...p, barcode: String(p.palletId) })),
    [sheet],
  );
  const onHand = pallets.filter((p) => p.quantity > 0);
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

  const all = options.ahead ? aheadRun : pallets;
  const chosen = options.ahead ? aheadRun : onHand.filter((p) => !skipped.has(p.palletId));
  const printable = options.ahead || onHand.length > 0;
  const set = (patch: Partial<LabelOptions>) => onOptionsChange({ ...options, ...patch });
  const supplier = sheet.supplierOrders.find((o) => o.poNo === options.supplierPo) ?? null;

  // What the labels print, as a key: the PDF is made again only when it changes.
  const labelRun = { pallets: chosen, all, copies };
  const labelOptions = {
    blind: options.blind,
    address: options.address,
    companyAddress,
    blankAddress: options.blankAddress,
    supplier,
  };
  const printKey = JSON.stringify([labelRun, labelOptions]);
  const make = useMemo(
    () => (chosen.length === 0 ? null : () => makePalletLabelsPdf(sheet, labelRun, labelOptions)),
    [sheet, printKey],
  );
  const pdf = usePdf(make);
  const view = usePdfFrame(pdf);

  return (
    <PrintShell
      title={title}
      back={back}
      fileName={title}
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
            <DownloadPdf url={view.url} fileName={title} />
            <PrintButton
              disabled={chosen.length === 0 || !view.ready}
              print={view.print}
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
      {printable &&
        (chosen.length === 0 ? (
          <PrintNotice
            title="Nothing to print"
            reasons={[
              options.ahead
                ? "Fix the numbers above to print labels ahead of production."
                : "Tick a pallet to label.",
            ]}
          />
        ) : (
          <PdfFrame pdf={pdf} frame={view.frame} onLoad={view.onLoad} title={`${title} PDF`} />
        ))}
    </PrintShell>
  );
}
