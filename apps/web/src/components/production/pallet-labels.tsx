import { useAtomValue } from "@effect/atom-react";
import type { CompanySettings, JobSheet } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useMemo, useState } from "react";
import { Choice } from "@/components/choice";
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
  MAX_ON_PALLET,
  wholeUpTo,
} from "@/components/production/pallet-label-run";
import { makePalletLabelsPdf } from "@/components/production/production-pdf";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatInteger } from "@/lib/format";
import { companySettingsAtom } from "@/rpc/invoices";
import { jobSheetQuery } from "@/rpc/production";

function Tick({
  checked,
  onChange,
  children,
}: {
  readonly checked: boolean;
  readonly onChange: (on: boolean) => void;
  readonly children: string;
}) {
  return (
    <Label className="text-sm font-normal">
      <Checkbox checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      {children}
    </Label>
  );
}

function AheadBox({
  label,
  invalid,
  onType,
  ...input
}: {
  readonly label: string;
  readonly value: string;
  readonly invalid: boolean;
  readonly onType: (text: string) => void;
  readonly max?: number;
  readonly className: string;
}) {
  return (
    <Label className="grid gap-1.5 text-sm font-normal">
      {label}
      <Input
        type="number"
        min={1}
        aria-invalid={invalid || undefined}
        onChange={(e) => onType(e.target.value)}
        {...input}
      />
    </Label>
  );
}

/** The pallet label page: for the pallets a job booked to stock, or ahead of production. */
export function PalletLabelsPrint({
  woNo,
  options,
  palletIds,
  floor = false,
  onOptionsChange,
}: {
  readonly woNo: number;
  readonly options: LabelOptions;
  readonly palletIds: ReadonlyArray<number> | null;
  readonly floor?: boolean;
  readonly onOptionsChange: (options: LabelOptions) => void;
}) {
  const result = useAtomValue(jobSheetQuery(woNo));
  const companyResult = useAtomValue(companySettingsAtom);
  const back = floor ? <BackToFloor /> : <BackToJob woNo={woNo} />;
  const title = `Pallet labels for job ${woNo}`;
  // RL Packaging's address prints on a label: the labels wait for it (a failed load prints none).
  if (!AsyncResult.isSuccess(result) || AsyncResult.isInitial(companyResult)) {
    return (
      <PrintShell title={title} back={back}>
        {AsyncResult.isFailure(result) ? (
          <PrintNotice title="Can't print" reasons={[`Job ${woNo} was not found.`]} />
        ) : (
          <DocumentSkeleton />
        )}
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
  const aheadCount = wholeUpTo(MAX_AHEAD_LABELS, run.count);
  const aheadQty = wholeUpTo(MAX_ON_PALLET, run.perPallet);
  const aheadLast = run.last.trim() === "" ? aheadQty : wholeUpTo(MAX_ON_PALLET, run.last);
  const aheadProblem =
    aheadCount === null
      ? `Labels: a whole number from 1 to ${MAX_AHEAD_LABELS}. Print more in another run.`
      : aheadQty === null
        ? "Pallet quantity: a whole number above 0."
        : "Last pallet: a whole number above 0, or blank for a full one.";
  const aheadRun =
    aheadCount !== null && aheadQty !== null && aheadLast !== null
      ? aheadPallets(sheet.partNo, aheadCount, aheadQty, aheadLast)
      : null;

  const all = options.ahead ? (aheadRun ?? []) : sheet.pallets;
  const chosen = options.ahead ? all : onHand.filter((p) => !skipped.has(p.palletId));
  const printable = options.ahead || onHand.length > 0;
  const set = (patch: Partial<LabelOptions>) => onOptionsChange({ ...options, ...patch });
  const supplier = sheet.supplierOrders.find((o) => o.poNo === options.supplierPo) ?? null;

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
            <Tick
              checked={options.blind}
              onChange={(blind) =>
                set({
                  blind,
                  // RL Packaging's address would give the name away.
                  ...(blind && options.address === "company" ? { address: null } : {}),
                })
              }
            >
              Blind (no RL Packaging)
            </Tick>
            <Label className="text-sm font-normal">
              Address
              <Choice
                value={options.address ?? "none"}
                onChange={(v) => set({ address: v === "company" || v === "customer" ? v : null })}
                options={[
                  ["none", "No address"],
                  !options.blind && ["company", "Company address"],
                  !options.blankAddress && ["customer", "Customer address"],
                ]}
                aria-label="Address"
                className="h-8 w-40"
              />
            </Label>
            <Tick
              checked={options.blankAddress}
              onChange={(blankAddress) =>
                set({
                  blankAddress,
                  // The line takes the place of the customer's printed address.
                  ...(blankAddress && options.address === "customer" ? { address: null } : {}),
                })
              }
            >
              Blank address
            </Tick>
            {sheet.supplierOrders.length > 0 && (
              <Label className="text-sm font-normal">
                Supplier label
                <Choice
                  value={supplier ? String(supplier.poNo) : "none"}
                  onChange={(v) => set({ supplierPo: v === "none" ? null : Number(v) })}
                  options={[
                    ["none", "Not a supplier label"],
                    ...sheet.supplierOrders.map(
                      (o) =>
                        [
                          String(o.poNo),
                          <>
                            PO {o.poNo} · {o.supplierName}
                          </>,
                        ] as const,
                    ),
                  ]}
                  aria-label="Supplier label"
                  className="h-8 w-56"
                />
              </Label>
            )}
            <Label className="text-sm font-normal">
              Copies of each
              <Input
                type="number"
                min={1}
                max={MAX_COPIES}
                value={copies}
                onChange={(e) => {
                  const typed = Math.trunc(Number(e.target.value)) || 1;
                  setCopies(Math.min(MAX_COPIES, Math.max(1, typed)));
                }}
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
          <AheadBox
            label="Labels"
            max={MAX_AHEAD_LABELS}
            value={run.count}
            invalid={aheadCount === null}
            onType={(count) => setAhead({ ...run, count })}
            className="w-24 tabular"
          />
          <AheadBox
            label="Pallet quantity"
            value={run.perPallet}
            invalid={aheadQty === null}
            onType={(perPallet) => setAhead({ ...run, perPallet })}
            className="w-28 tabular"
          />
          <AheadBox
            label="Last pallet"
            value={run.last}
            invalid={aheadQty !== null && aheadLast === null}
            onType={(last) => setAhead({ ...run, last })}
            className="w-28 tabular"
          />
          {aheadRun ? (
            <span className="text-muted-foreground pb-2 text-sm tabular">
              {formatInteger(aheadRun.reduce((sum, p) => sum + p.quantity, 0))} of{" "}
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
