import type { ReactNode } from "react";
import { CustomerLink, SupplierLink } from "@/components/links";
import { cn } from "@/lib/utils";

/**
 * Cells of the purchasing tables that hold long text: they keep a row to one line, cutting the
 * text short with the whole of it in the tooltip. `data-whole` keeps the table from wrapping them
 * when it runs out of room (`data-table/fit.ts`); on paper, where nothing can be hovered, the text
 * wraps instead.
 */
const cut =
  "truncate print:max-w-none print:overflow-visible print:whitespace-normal! print:[contain:none]";

const Dash = () => <span className="text-muted-foreground/60">—</span>;

/** Text no wider than `className` allows (12rem unless it says otherwise). */
export function CutShort({
  text,
  children,
  className,
}: {
  /** The whole text, for the tooltip. */
  readonly text: string | null | undefined;
  /** What to show, when it is more than the text (a link). */
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  if (!text) return <Dash />;
  return (
    <span data-whole="" title={text} className={cn("block max-w-48", cut, className)}>
      {children || text}
    </span>
  );
}

/** For the column of a `FillText`. */
export const fillColumn = "w-full";

/**
 * A description that takes the room the table's other columns leave (`contain`: its own length
 * doesn't widen the table). One to a table, in a column with `className: fillColumn`.
 */
export function FillText({
  text,
  children,
  className,
}: {
  readonly text: string | null | undefined;
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  return (
    <span
      data-whole=""
      title={text || undefined}
      className={cn("block min-w-32 [contain:inline-size]", cut, className)}
    >
      {children || text || <Dash />}
    </span>
  );
}

/** A record's code, linked, with its name beside it as far as it fits. */
function CodeAndName({
  link,
  code,
  name,
  className,
}: {
  readonly link: ReactNode;
  readonly code: string;
  readonly name: string | null;
  readonly className?: string | undefined;
}) {
  return (
    <span
      data-whole=""
      title={name ? `${code} ${name}` : code}
      className={cn(
        "flex max-w-36 items-baseline gap-1.5 min-[1400px]:max-w-44 min-[1800px]:max-w-64 print:max-w-none",
        className,
      )}
    >
      {link}{" "}
      {name && <span className={cn("text-muted-foreground min-w-0", cut)}>{name}</span>}
    </span>
  );
}

export function SupplierCell({
  code,
  name,
  className,
}: {
  readonly code: string;
  readonly name: string;
  readonly className?: string;
}) {
  return (
    <CodeAndName
      link={<SupplierLink code={code} />}
      code={code}
      name={name}
      className={className}
    />
  );
}

export function CustomerCell({
  code,
  name,
  className,
}: {
  readonly code: string | null;
  readonly name: string | null;
  readonly className?: string;
}) {
  if (code === null) return <Dash />;
  return (
    <CodeAndName
      link={<CustomerLink code={code} />}
      code={code}
      name={name}
      className={className}
    />
  );
}
