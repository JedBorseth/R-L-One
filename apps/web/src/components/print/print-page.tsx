import { useAtomValue } from "@effect/atom-react";
import { printedPhone } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PrinterIcon } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { BrandLogo } from "@/components/app/brand";
import { useTabTitle } from "@/components/app/breadcrumbs";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { code128Bars } from "@/lib/barcode";
import { cn } from "@/lib/utils";
import { myPreferencesAtom } from "@/rpc/access";

/**
 * Pieces every printed document shares: print CSS that hides the app chrome, the page
 * around a document (a screen-only toolbar), the letterhead, addresses and barcodes.
 * Documents print from the browser (Print, or Save as PDF); nothing is stored.
 */

/**
 * Print CSS: hide the sidebar, top bar and toasts, drop the floating panel's margins and
 * shadow, and print on white with the light tokens even when the screen is in dark mode: every
 * token a document may use, tints included, or a dark-mode tint prints as a black block.
 *
 * Chrome prints the date, tab title, address and page count in the margins unless the page puts
 * something there itself, and decides for the top and the bottom apart: hence an empty box in
 * each (`none` doesn't count).
 */
const printCss = (page: string) => `
@media print {
  @page {
    @top-left { content: ""; }
    @bottom-left { content: ""; }
    ${page}
  }
  :root, .dark {
    color-scheme: light;
    --background: oklch(1 0 0);
    --foreground: oklch(0.205 0.008 60);
    --card: oklch(1 0 0);
    --card-foreground: oklch(0.205 0.008 60);
    --muted: oklch(0.965 0.004 75);
    --muted-foreground: oklch(0.45 0.01 60);
    --border: oklch(0.85 0.005 75);
    --secondary: oklch(0.965 0.004 75);
    --secondary-foreground: oklch(0.225 0.008 60);
    --accent: oklch(0.955 0.005 75);
    --accent-foreground: oklch(0.205 0.008 60);
    --brand: oklch(0.66 0.15 55);
    --brand-foreground: oklch(0.99 0.01 75);
    --brand-soft: oklch(0.96 0.03 70);
    --brand-ink: oklch(0.49 0.12 52);
    --success-soft: oklch(0.96 0.045 145);
    --success-ink: #006c10;
    --warning-soft: oklch(0.97 0.06 90);
    --warning-ink: oklch(0.5 0.11 70);
    --serious-soft: oklch(0.96 0.035 50);
    --serious-ink: oklch(0.52 0.15 45);
    --critical-soft: oklch(0.96 0.03 25);
    --critical-ink: oklch(0.5 0.19 27);
    --info-soft: oklch(0.96 0.025 250);
    --info-ink: oklch(0.48 0.16 255);
  }
  html, body { background: #fff !important; }
  [data-slot="sidebar"], [data-slot="sidebar-gap"], [data-slot="sidebar-container"],
  [data-slot="sidebar-inset"] > header, [data-sonner-toaster] { display: none !important; }
  [data-slot="sidebar-wrapper"] { display: block !important; min-height: 0 !important; background: #fff !important; }
  [data-slot="sidebar-inset"] { margin: 0 !important; box-shadow: none !important; border-radius: 0 !important; }
  .print-document { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .print-page-break { break-after: page; }
  .one-page { zoom: var(--page-fit, 1); }
}
`;

/** Letter portrait with half-inch margins: quotes, despatch notes, invoices. */
export const LETTER_PAGE = "size: letter; margin: 0.5in;";
/**
 * Job sheets: letter portrait, a quarter inch top and bottom (as near the edge as an office
 * laser prints) so the docket gets every bit of the page's height, half an inch each side.
 */
export const DOCKET_PAGE = "size: letter; margin: 0.25in 0.5in;";
/**
 * Labels print on US Letter from an office printer, one to a page (go-live questionnaire E6:
 * "Regular office printers"); there is no label printer.
 */
export const LABEL_PAGE = "size: letter portrait; margin: 0.25in;";
/**
 * How much a label drawn at 4 x 6 inches is enlarged on paper: 6.8 x 10.2 inches, inside the
 * 8 x 10.5 inches a letter page leaves within its margins.
 */
export const LABEL_PRINT_SCALE = 1.7;

export function PrintStyles({ page = LETTER_PAGE }: { readonly page?: string | undefined }) {
  return <style>{printCss(page)}</style>;
}

/** The page around a printed document: a toolbar (screen only) and the document. */
export function PrintShell({
  title,
  back,
  actions,
  page,
  fileName,
  className,
  children,
}: {
  readonly title: ReactNode;
  readonly back: ReactNode;
  readonly actions?: ReactNode;
  /** Classes for the page, e.g. a wider `max-w-…` for a document with a side column. */
  readonly className?: string | undefined;
  /** `@page` rules; letter portrait by default. */
  readonly page?: string | undefined;
  /**
   * What Save as PDF names the file (without `.pdf`): the tab title while the page is open,
   * which browsers use as the PDF's name.
   */
  readonly fileName?: string | undefined;
  readonly children: ReactNode;
}) {
  useTabTitle(fileName);
  return (
    <div
      className={cn(
        "mx-auto flex w-full max-w-[60rem] flex-col gap-4 px-4 py-6 sm:px-6 lg:py-8 print:max-w-none print:p-0",
        className,
      )}
    >
      <PrintStyles page={page} />
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="max-w-full min-w-0 space-y-1">
          {back}
          <h1 className="truncate text-2xl font-semibold tracking-[-0.02em]">{title}</h1>
        </div>
        {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

/**
 * The page last printed on opening, and when: several Print buttons on one page, or React
 * running an effect twice, open the print dialog once.
 */
let lastAutoPrint: { readonly page: string; readonly at: number } | undefined;

/**
 * Prints the page; `onPrint` runs first (to record the print) and may be async. For a user
 * whose preferences say "print immediately" (Setup › Users and roles), the first Print button
 * on a document presses itself once it is enabled, unless `printOnOpen` is false.
 */
export function PrintButton({
  disabled,
  onPrint,
  onPrinted,
  print: printDocument = () => window.print(),
  label = "Print",
  printOnOpen = true,
  autoPrint = false,
}: {
  readonly disabled?: boolean;
  /** What printing does: the page by default; a PDF shown on it prints its frame instead. */
  readonly print?: () => void;
  readonly onPrint?: (() => void | Promise<void>) | undefined;
  /** Once the browser's print dialog has closed (printed or not). */
  readonly onPrinted?: (() => void) | undefined;
  readonly label?: string | undefined;
  readonly printOnOpen?: boolean;
  /**
   * Press itself once enabled whatever the user's preference: the shop floor's one-tap print
   * (Trello card 102) opens the page to print it.
   */
  readonly autoPrint?: boolean;
}) {
  const preferences = useAtomValue(myPreferencesAtom);
  const printImmediately =
    autoPrint || (AsyncResult.isSuccess(preferences) && preferences.value.printImmediately);
  const print = async () => {
    await onPrint?.();
    printDocument();
    onPrinted?.();
  };
  const printRef = useRef(print);
  printRef.current = print;
  useEffect(() => {
    if (!printOnOpen || !printImmediately || disabled) return;
    const page = window.location.pathname + window.location.search;
    const now = Date.now();
    if (lastAutoPrint?.page === page && now - lastAutoPrint.at < 5000) return;
    lastAutoPrint = { page, at: now };
    // Let the document finish laying out (one-page fitting) before the dialog opens.
    setTimeout(() => void printRef.current(), 400);
  }, [printOnOpen, printImmediately, disabled]);
  return (
    <Button onClick={print} disabled={disabled}>
      <PrinterIcon />
      {label}
    </Button>
  );
}

/** A screen-only notice in place of a document. */
export function PrintNotice({
  title,
  reasons,
  children,
}: {
  readonly title: string;
  readonly reasons: ReadonlyArray<string>;
  readonly children?: ReactNode;
}) {
  return (
    <div className="bg-card shadow-card rounded-xl p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      <ul className="text-warning-ink bg-warning-soft mt-3 space-y-1 rounded-md px-3 py-2 text-sm">
        {reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      {children && <div className="mt-4 flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export function DocumentSkeleton() {
  return (
    <div className="bg-card shadow-card mx-auto w-full max-w-[8.5in] space-y-4 rounded-xl p-5 sm:p-10">
      <div className="flex justify-between">
        <Skeleton className="h-11 w-48" />
        <Skeleton className="h-11 w-36" />
      </div>
      <Skeleton className="h-16 w-64" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-20 w-full opacity-60" />
    </div>
  );
}

/** A letter-size sheet: a card on screen, the bare page in print. */
export function PrintSheet({
  label,
  className,
  onePage = false,
  children,
}: {
  readonly label: string;
  readonly className?: string;
  /**
   * Never print on more than one page, and fill it: the sheet is laid out at the printed
   * width of `DOCKET_PAGE` and, when it is taller than the page, printed scaled down just
   * enough to fit. When it is shorter it is stretched to the page's height: parts marked
   * `grow` (write-in boxes) take the room left, and `--page-spare` says how much there was.
   */
  readonly onePage?: boolean;
  readonly children: ReactNode;
}) {
  const sheet =
    "print-document bg-card text-card-foreground shadow-card mx-auto w-full max-w-[8.5in] rounded-xl p-5 text-sm leading-snug sm:p-8 print:max-w-none print:rounded-none print:p-0 print:shadow-none";
  if (!onePage) {
    return (
      <article aria-label={label} className={cn(sheet, className)}>
        {children}
      </article>
    );
  }
  return (
    <article aria-label={label} className={cn(sheet, "overflow-x-auto print:overflow-visible")}>
      <OnePage className={className}>{children}</OnePage>
    </article>
  );
}

/** The printable area of a `DOCKET_PAGE`, in CSS pixels (96 per inch). */
const DOCKET_CONTENT = { width: 7.5 * 96, height: 10.5 * 96 };
/**
 * Room left for rounding between the screen layout and the printed one: a sheet printed
 * scaled down wraps its text a little differently, and 1.5% was not enough for a long one.
 */
const FIT_SLACK = 0.97;

function OnePage({
  className,
  children,
}: {
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      // Measure the screen layout only: in print the sheet is already scaled.
      if (window.matchMedia("print").matches) return;
      const page = DOCKET_CONTENT.height * FIT_SLACK;
      // The sheet's own height, before it is stretched; setting the same values again leaves
      // its size unchanged, so the observer does not fire again.
      el.style.setProperty("--page-spare", "0px");
      el.style.minHeight = "0";
      const height = el.scrollHeight;
      el.style.setProperty("--page-fit", String(Math.min(1, page / height)));
      el.style.setProperty("--page-spare", `${Math.max(0, Math.floor(page - height))}px`);
      el.style.minHeight = `${Math.floor(page)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className={cn("one-page mx-auto flex flex-col", className)}
      style={{ width: DOCKET_CONTENT.width }}
    >
      {children}
    </div>
  );
}

/** RL Packaging's logo on the left, the document's title and facts on the right. */
export function Letterhead({
  title,
  subtitle,
  from,
  children,
}: {
  readonly title: string;
  readonly subtitle?: ReactNode;
  /** Under the logo: the sender's address and contact details. */
  readonly from?: ReactNode;
  /** Usually a `<FactList>` under the title. */
  readonly children?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 border-b-2 border-foreground pb-3 sm:flex-row sm:items-start sm:justify-between print:flex-row">
      {from ? (
        <div className="flex shrink-0 flex-col gap-1.5">
          <BrandLogo className="h-14 w-fit" />
          {from}
        </div>
      ) : (
        <BrandLogo className="h-14 shrink-0" />
      )}
      <div className="sm:text-right print:text-right">
        <div className="text-xl font-bold tracking-[0.08em] uppercase">{title}</div>
        {subtitle && <div className="text-muted-foreground text-xs">{subtitle}</div>}
        {children}
      </div>
    </header>
  );
}

/** Label/value pairs in two columns. */
export function FactList({
  facts,
  className,
}: {
  readonly facts: ReadonlyArray<readonly [string, ReactNode]>;
  readonly className?: string;
}) {
  return (
    <dl className={cn("mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm", className)}>
      {facts.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SectionHeading({ children }: { readonly children: ReactNode }) {
  return (
    <h2 className="text-muted-foreground mb-1 text-[11px] font-semibold tracking-[0.06em] uppercase">
      {children}
    </h2>
  );
}

export interface AddressLike {
  readonly name: string;
  readonly lines: ReadonlyArray<string>;
  readonly city: string;
  readonly region: string;
  readonly postcode: string;
  readonly country?: string;
  readonly phone?: string;
  /** Who to ask for there. */
  readonly contactName?: string;
}

/** An address as printed: name, lines, "City BC  V2T 1A1", country when not Canada. */
export function AddressBlock({
  address,
  empty = "—",
}: {
  readonly address: AddressLike | null;
  readonly empty?: ReactNode;
}) {
  if (!address) return <p className="text-muted-foreground">{empty}</p>;
  const place = [address.city, address.region].filter(Boolean).join(" ");
  const last = [place, address.postcode].filter(Boolean).join("  ");
  return (
    <address className="not-italic">
      <div className="font-medium">{address.name}</div>
      {address.lines.filter(Boolean).map((line) => (
        <div key={line}>{line}</div>
      ))}
      {last && <div>{last}</div>}
      {address.country && address.country !== "CA" && <div>{address.country}</div>}
      {address.contactName && (
        <div className="text-muted-foreground">Contact: {address.contactName}</div>
      )}
      {printedPhone(address.phone) && (
        <div className="text-muted-foreground">Tel. {address.phone}</div>
      )}
    </address>
  );
}

/** A Code 128 barcode of `value` with the value printed under it. */
export function Barcode({
  value,
  className,
  height = 48,
  showText = true,
}: {
  readonly value: string;
  readonly className?: string;
  /** Bar height in modules. */
  readonly height?: number;
  readonly showText?: boolean;
}) {
  const { bars, total } = code128Bars(value);
  return (
    <figure className={cn("inline-flex flex-col items-center", className)}>
      <svg
        viewBox={`0 0 ${total} ${height}`}
        preserveAspectRatio="none"
        className="min-h-0 w-full flex-1"
        role="img"
        aria-label={`Barcode ${value}`}
        shapeRendering="crispEdges"
      >
        <rect width={total} height={height} fill="#fff" />
        {bars.map(([x, w]) => (
          <rect key={x} x={x} width={w} height={height} fill="#000" />
        ))}
      </svg>
      {showText && <figcaption className="font-mono text-xs tracking-[0.2em]">{value}</figcaption>}
    </figure>
  );
}
