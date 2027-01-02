import { Link, type LinkProps } from "@tanstack/react-router";
import {
  ArrowDownRightIcon,
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CircleAlertIcon,
  MinusIcon,
  RotateCwIcon,
  SearchXIcon,
} from "lucide-react";
import type { ComponentType, ReactNode, Ref } from "react";
import { Button } from "@/components/ui/button";
import { DashboardBackLink } from "@/lib/from-dashboard";
import { cn } from "@/lib/utils";

/**
 * Layout primitives for staff pages. A page is `<Page>` with a `<PageHeader>` and then
 * panels, stat tiles and tables. Keep pages to these so every screen shares one rhythm.
 */

export function Page({
  children,
  className,
  width = "default",
  ...form
}: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly width?: "default" | "narrow" | "full";
  /** With `data-form`, of a page that is one form without a `<form>` (`useLongForm`). */
  readonly ref?: Ref<HTMLDivElement>;
  readonly "data-form"?: string;
}) {
  return (
    <div
      {...form}
      data-slot="page"
      className={cn(
        "mx-auto flex w-full flex-col gap-6 compact:gap-3 px-4 py-6 compact:px-4 compact:pt-3 sm:px-6 lg:px-8 lg:py-8",
        width === "default" && "max-w-[1440px] compact:max-w-[1800px]",
        width === "narrow" && "max-w-3xl",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly actions?: ReactNode;
  readonly eyebrow?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 compact:items-center compact:gap-x-4 compact:gap-y-2 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
      {/* No wider than the page: in a column its items are as wide as what is in them. */}
      <div className="max-w-full min-w-0 space-y-1 compact:flex compact:flex-wrap compact:items-baseline compact:gap-x-3 compact:space-y-0 sm:flex-1 sm:basis-64">
        <DashboardBackLink className="compact:basis-full" />
        {eyebrow && <div className="text-muted-foreground text-xs font-medium">{eyebrow}</div>}
        {/* On a phone a long title takes more lines: there is no hovering over it for the rest. */}
        <h1 className="text-foreground text-2xl max-sm:wrap-anywhere sm:truncate font-semibold tracking-[-0.02em] compact:max-w-full compact:text-lg">
          {title}
        </h1>
        {description && (
          <p className="text-muted-foreground text-sm compact:text-[13px]">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2 print:hidden">
          {actions}
        </div>
      )}
    </header>
  );
}

/** A surface for a chart, table or list, with an optional title row. */
export function Panel({
  title,
  description,
  action,
  children,
  className,
  contentClassName,
}: {
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  readonly action?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
  readonly contentClassName?: string;
}) {
  return (
    <section
      data-slot="panel"
      className={cn(
        "bg-card text-card-foreground shadow-card min-w-0 rounded-xl compact:rounded-md",
        className,
      )}
    >
      {(title || action) && (
        // Over a frozen filter row, whose background reaches up here and would trim the buttons.
        // The title keeps 12rem beside the buttons; in a panel with less room they go under it.
        <div className="relative z-13 flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-(--panel-p) pt-(--panel-head-pt) compact:items-center">
          <div className="min-w-0 flex-1 basis-48 compact:flex compact:flex-wrap compact:items-baseline compact:gap-x-2">
            {title && <h2 className="text-sm font-semibold tracking-[-0.01em]">{title}</h2>}
            {description && (
              <p className="text-muted-foreground mt-0.5 text-xs compact:mt-0">{description}</p>
            )}
          </div>
          {action && <div className="max-w-full min-w-0">{action}</div>}
        </div>
      )}
      <div
        className={cn(
          "min-w-0 p-(--panel-p)",
          (title || action) && "pt-(--panel-head-gap)",
          contentClassName,
        )}
      >
        {children}
      </div>
    </section>
  );
}

export type Trend = "up" | "down" | "flat";

/**
 * A headline number. `delta` is a signed change vs `deltaLabel` (e.g. "vs last month"), which also
 * shows on its own, to say why there is no change to give ("No sales in the same days last month");
 * `goodWhen` says which direction is good so the colour means the right thing.
 */
export function StatCard({
  label,
  link,
  value,
  icon: Icon,
  delta,
  deltaLabel,
  goodWhen = "up",
  footer,
  chart,
  className,
}: {
  readonly label: string;
  /** The list of what it counts, opened by a click anywhere on it. */
  readonly link?: LinkProps;
  readonly value: ReactNode;
  readonly icon?: ComponentType<{ className?: string }>;
  readonly delta?: { readonly value: string; readonly trend: Trend } | undefined;
  readonly deltaLabel?: string;
  readonly goodWhen?: "up" | "down";
  readonly footer?: ReactNode;
  readonly chart?: ReactNode;
  readonly className?: string;
}) {
  const good =
    delta && delta.trend !== "flat" ? (delta.trend === "up") === (goodWhen === "up") : undefined;
  const DeltaIcon =
    delta?.trend === "up"
      ? ArrowUpRightIcon
      : delta?.trend === "down"
        ? ArrowDownRightIcon
        : MinusIcon;
  return (
    <section
      className={cn(
        "bg-card text-card-foreground shadow-card relative flex flex-col overflow-hidden rounded-xl p-5 compact:rounded-md compact:flex-row compact:flex-wrap compact:content-start compact:items-baseline compact:gap-x-2 compact:gap-y-0.5 compact:px-3 compact:py-2",
        link && "hover:bg-muted/60 transition-colors",
        className,
      )}
    >
      <div className="text-muted-foreground flex items-center gap-2 text-[13px] font-medium compact:basis-full compact:text-xs">
        {Icon && <Icon className="size-4" />}
        {link ? (
          <Link {...link} className="after:absolute after:inset-0">
            {label}
          </Link>
        ) : (
          label
        )}
      </div>
      <div className="mt-3 flex items-end justify-between gap-3 compact:mt-0">
        <div className="text-[1.75rem] leading-none font-semibold tracking-[-0.03em] compact:text-lg compact:leading-6">
          {value}
        </div>
        {chart && <div className="-mb-1 h-9 w-24 shrink-0 compact:hidden">{chart}</div>}
      </div>
      {(delta || deltaLabel || footer) && (
        <div className="text-muted-foreground mt-3 flex items-center gap-1.5 text-xs compact:mt-0">
          {delta && (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium tabular",
                good === true && "bg-success-soft text-success-ink",
                good === false && "bg-critical-soft text-critical-ink",
                good === undefined && "bg-muted text-muted-foreground",
              )}
            >
              <DeltaIcon className="size-3" />
              {delta.value}
            </span>
          )}
          {deltaLabel && <span>{deltaLabel}</span>}
          {footer}
        </div>
      )}
    </section>
  );
}

export type Tone = "neutral" | "info" | "success" | "warning" | "serious" | "critical" | "brand";

const toneClasses: Record<Tone, { pill: string; dot: string }> = {
  neutral: { pill: "bg-muted text-muted-foreground", dot: "bg-muted-foreground/60" },
  info: { pill: "bg-info-soft text-info-ink", dot: "bg-info" },
  success: { pill: "bg-success-soft text-success-ink", dot: "bg-success" },
  warning: { pill: "bg-warning-soft text-warning-ink", dot: "bg-warning" },
  serious: { pill: "bg-serious-soft text-serious-ink", dot: "bg-serious" },
  critical: { pill: "bg-critical-soft text-critical-ink", dot: "bg-critical" },
  brand: { pill: "bg-brand-soft text-foreground", dot: "bg-brand" },
};

/** A status pill: a coloured dot plus the label, so colour never carries meaning alone. */
export function StatusBadge({
  tone,
  children,
  className,
  wrap = false,
}: {
  readonly tone: Tone;
  readonly children: ReactNode;
  readonly className?: string;
  /** A long label goes onto more lines in a narrow place, the pill growing with it. */
  readonly wrap?: boolean;
}) {
  const t = toneClasses[tone];
  return (
    <span
      data-slot={wrap ? undefined : "badge"}
      data-whole={wrap ? undefined : ""}
      className={cn(
        "inline-flex items-center gap-1.5 px-2 text-xs font-medium",
        wrap
          ? "min-h-[22px] rounded-xl py-0.5 whitespace-normal compact:min-h-5"
          : "h-[22px] rounded-full whitespace-nowrap compact:h-5",
        t.pill,
        className,
      )}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", t.dot)} aria-hidden />
      {children}
    </span>
  );
}

/** A monospaced identifier (order numbers, account codes). */
export function Code({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <span className={cn("text-foreground font-mono text-[12.5px] font-medium", className)}>
      {children}
    </span>
  );
}

/** Centered message for an empty or failed list. */
export function EmptyMessage({
  icon: Icon,
  title,
  description,
  action,
}: {
  readonly icon?: ComponentType<{ className?: string }>;
  readonly title: string;
  readonly description?: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center compact:flex-row compact:flex-wrap compact:gap-x-3 compact:gap-y-1 compact:px-3 compact:py-2">
      {Icon && (
        <div className="bg-muted text-muted-foreground mb-1 flex size-10 items-center justify-center rounded-lg compact:hidden">
          <Icon className="size-5" />
        </div>
      )}
      <p className="text-sm font-medium compact:text-[13px]">{title}</p>
      {description && (
        <p className="text-muted-foreground max-w-sm text-sm compact:max-w-none compact:text-xs">
          {description}
        </p>
      )}
      {action && <div className="mt-2 compact:mt-0">{action}</div>}
    </div>
  );
}

/**
 * A record page whose record does not exist, including a malformed id in the URL:
 * `<RecordNotFound kind="Supplier" id={code} back={{ to: "/suppliers", label: "All suppliers" }} />`.
 */
export function RecordNotFound({
  kind,
  id,
  back,
}: {
  /** What the record is, capitalised: "Supplier", "Stocktake". */
  readonly kind: string;
  /** The id as it appears in the URL. */
  readonly id: string;
  /** The list to go back to. */
  readonly back: { readonly to: NonNullable<LinkProps["to"]>; readonly label: string };
}) {
  return (
    <Page>
      <Panel>
        <EmptyMessage
          icon={SearchXIcon}
          title={`${kind} ${id} doesn't exist`}
          description="Check the number or code, or find it in the list."
          action={
            <Button asChild variant="outline" size="sm">
              <Link to={back.to}>
                <ArrowLeftIcon />
                {back.label}
              </Link>
            </Button>
          }
        />
      </Panel>
    </Page>
  );
}

/** A page whose data failed to load for a reason other than not existing, with a retry. */
export function LoadFailed({
  what,
  why,
  onRetry,
}: {
  /** What failed to load: "this supplier". */
  readonly what: string;
  /** Why (`describeCause`): only a call that never got through is the connection's fault. */
  readonly why: string;
  /** Runs the query again (`useAtomRefresh(atom)`). */
  readonly onRetry: () => void;
}) {
  return (
    <Page>
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title={`Couldn't load ${what}`}
          description={why}
          action={
            <Button variant="outline" size="sm" onClick={onRetry}>
              <RotateCwIcon />
              Try again
            </Button>
          }
        />
      </Panel>
    </Page>
  );
}
