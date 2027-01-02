import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type IsoDate,
  type QuotingSettingsValue,
  type SpecDetail,
  type SpecSummary,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon, PrinterIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { DownloadPdfButton, PdfFrame, usePdf, usePdfPrint } from "@/components/pdf/kit/viewer";
import { customerCopyRefusal } from "@/components/print/customer-copy";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import type { QuotePdfInput } from "@/components/quotes/pdf/quote-pdf-data";
import { makeQuotePdf, usePdfInput } from "@/components/quotes/pdf/use-quote-pdf";
import { quoteFileName } from "@/components/quotes/workflow/print-page";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { todayIso } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { customerAtom } from "@/rpc/customers";
import { quotingSetupAtom } from "@/rpc/quoting-setup";
import { orderedSpecAtom, specSummaryQuery } from "@/rpc/specs";
import { itemPricesDoc, itemPricesRefusal } from "./pdf/item-prices";

/**
 * Print prices (docs/quoting.md, "Printing an item's prices"): the approved prices of one item, or
 * of several of one customer, as the customer's quotation. The button on the item page, and the
 * page it opens (`/specs/print?items=…`).
 */

/** Whether the signed-in user may print an item's prices: they see selling prices and quotes. */
export function useCanPrintItemPrices(): boolean {
  const { can, canCall } = useAccess();
  return can("prices.view") && canCall("getQuotingSetup") && canCall("getSpec");
}

/** "Print prices" on the item page; greyed out, with why beside it, while there is nothing to print. */
export function PrintPricesButton({ spec }: { readonly spec: SpecDetail }) {
  const allowed = useCanPrintItemPrices();
  const { canCall } = useAccess();
  const reasonId = useId();
  const customer = AsyncResult.getOrElse(
    useAtomValue(
      queryIf(allowed && canCall("getCustomer"), () =>
        customerAtom(spec.customerCode as CustomerCode),
      ),
    ),
    () => null,
  );
  if (!allowed) return null;
  const refusal = itemPricesRefusal(spec, customer);
  const label = (
    <>
      <PrinterIcon />
      Print prices
    </>
  );
  if (refusal === null) {
    return (
      <Button variant="outline" size="sm" asChild>
        <Link to="/specs/print" search={{ items: spec.specNo }}>
          {label}
        </Link>
      </Button>
    );
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="outline" size="sm" disabled aria-describedby={reasonId}>
        {label}
      </Button>
      <p id={reasonId} className="text-muted-foreground max-w-64 text-right text-xs">
        {refusal}
      </p>
    </div>
  );
}

const backLink =
  "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";

function Back({
  items,
  customerCode,
}: {
  readonly items: ReadonlyArray<string>;
  readonly customerCode?: string | undefined;
}) {
  const [only] = items;
  return items.length === 1 && only !== undefined ? (
    <Link to="/specs/$specNo" params={{ specNo: only }} className={backLink}>
      <ArrowLeftIcon className="size-3.5" />
      Item {only}
    </Link>
  ) : customerCode !== undefined ? (
    <Link
      to="/customers/$code"
      params={{ code: customerCode }}
      search={{ tab: "specs" }}
      className={backLink}
    >
      <ArrowLeftIcon className="size-3.5" />
      {customerCode} items
    </Link>
  ) : (
    <Link to="/specs" className={backLink}>
      <ArrowLeftIcon className="size-3.5" />
      Items
    </Link>
  );
}

const titleOf = (items: ReadonlyArray<string>) =>
  items.length === 1 ? `Item ${items[0]} · prices` : `${items.length} items · prices`;

/** The page's frame while there is no PDF: loading, or why there is none. */
function NoPdf({
  items,
  customerCode,
  reasons,
}: {
  readonly items: ReadonlyArray<string>;
  readonly customerCode?: string | undefined;
  readonly reasons?: ReadonlyArray<string>;
}) {
  return (
    <PrintShell title={titleOf(items)} back={<Back items={items} customerCode={customerCode} />}>
      {reasons ? <PrintNotice title="Can't print" reasons={reasons} /> : <DocumentSkeleton />}
    </PrintShell>
  );
}

export function ItemPricesPage({ items }: { readonly items: ReadonlyArray<string> }) {
  const allowed = useCanPrintItemPrices();
  if (!allowed) return <NoPdf items={items} reasons={[customerCopyRefusal()]} />;
  if (items.length === 0) {
    return (
      <PrintShell title="Item prices" back={<Back items={items} />}>
        <PrintNotice
          title="Can't print"
          reasons={[
            "No items picked. Tick them on the customer's Items tab, or open an item and press Print prices.",
          ]}
        />
      </PrintShell>
    );
  }
  return <LoadItems key={items.join(",")} items={items} />;
}

interface LoadedItem {
  readonly spec: SpecDetail;
  readonly summary: SpecSummary | undefined;
}

/** Each item as the version orders use, with the settings a quote prints by. */
function LoadItems({ items }: { readonly items: ReadonlyArray<string> }) {
  const atom = useMemo(
    () =>
      Atom.readable((get) => ({
        setup: get(quotingSetupAtom),
        specs: items.map((itemNo) => {
          const spec = get(orderedSpecAtom(itemNo));
          const specNo = AsyncResult.isSuccess(spec) ? spec.value.specNo : null;
          return {
            itemNo,
            spec,
            summary: specNo === null ? undefined : get(specSummaryQuery(specNo, false)),
          };
        }),
      })),
    [items],
  );
  const { setup, specs } = useAtomValue(atom);
  const loaded = useMemo(() => {
    const out: Array<LoadedItem> = [];
    for (const { spec, summary } of specs) {
      // The board's name is only a line on the paper: without it the rest still prints.
      if (!AsyncResult.isSuccess(spec) || (summary && AsyncResult.isInitial(summary))) return null;
      const rows = summary && AsyncResult.isSuccess(summary) ? summary.value : [];
      out.push({
        spec: spec.value,
        summary: rows.find((row) => row.specNo === spec.value.specNo),
      });
    }
    return out;
  }, [specs]);
  const failed = specs.find(({ spec }) => AsyncResult.isFailure(spec));
  if (failed) {
    return (
      <NoPdf
        items={items}
        reasons={[`Item ${failed.itemNo} was not found, or couldn't be loaded.`]}
      />
    );
  }
  if (AsyncResult.isFailure(setup)) {
    return (
      <NoPdf items={items} reasons={["Couldn't load the quoting settings. Reload to try again."]} />
    );
  }
  if (loaded === null || !AsyncResult.isSuccess(setup)) return <NoPdf items={items} />;
  const customers = new Map(loaded.map(({ spec }) => [spec.customerCode, spec.customerName]));
  if (customers.size > 1) {
    return (
      <NoPdf
        items={items}
        reasons={[
          `One document is for one customer, and these items are for ${customers.size} (${[...customers.values()].join(", ")}). Pick items of one customer.`,
        ]}
      />
    );
  }
  return <ItemPricesPdf items={items} loaded={loaded} settings={setup.value.settings} />;
}

const make = ({ input, title }: { readonly input: QuotePdfInput; readonly title: string }) =>
  makeQuotePdf(input, title);

function ItemPricesPdf({
  items,
  loaded,
  settings,
}: {
  readonly items: ReadonlyArray<string>;
  readonly loaded: ReadonlyArray<LoadedItem>;
  readonly settings: QuotingSettingsValue;
}) {
  const [today] = useState(() => todayIso() as IsoDate);
  const docs = useMemo(
    () =>
      loaded.map(({ spec, summary }, i) =>
        itemPricesDoc(spec, { summary, settings, today, place: i + 1 }),
      ),
    [loaded, settings, today],
  );
  const code = loaded[0]?.spec.customerCode;
  // In the customer's own currency, as their orders are: there is nothing to choose here.
  const input = usePdfInput({
    items: docs,
    settings,
    usd: loaded[0]?.spec.currencyCode === "USD",
  });
  const fileName = quoteFileName(docs.map((d) => d.quote)) ?? "Prices";
  const reasons = loaded.flatMap(
    ({ spec }) => itemPricesRefusal(spec, input?.customer ?? null) ?? [],
  );
  const toMake = useMemo(
    () => (input === null || reasons.length > 0 ? null : { input, title: fileName }),
    [input, reasons.length, fileName],
  );
  const pdf = usePdf(toMake, make);
  const url = pdf.status === "ready" ? pdf.url : null;
  const { frame, onLoad, ready, print } = usePdfPrint(url);
  if (reasons.length > 0) return <NoPdf items={items} customerCode={code} reasons={reasons} />;
  return (
    <PrintShell
      fileName={fileName}
      title={titleOf(items)}
      back={<Back items={items} customerCode={code} />}
      actions={
        <>
          <DownloadPdfButton url={url} fileName={fileName} />
          <PrintButton disabled={!ready} print={print} />
        </>
      }
    >
      <PdfFrame pdf={pdf} title="Item prices PDF" frame={frame} onLoad={onLoad} />
    </PrintShell>
  );
}
