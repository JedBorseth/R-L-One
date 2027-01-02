import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Text cut short to one line, all of it in the tooltip (docs/ui.md, "One record, one line"): up to
 * 12rem, unless `className` says otherwise. With `fill` it takes what the other columns leave and
 * never widens the table: for its one long column, whose `className` is `fillColumn`.
 * `data-table/fit.ts` may cut it further. Paper has it whole.
 */
export function OneLine({
  children,
  text = typeof children === "string" ? children : undefined,
  fill = false,
  className,
}: {
  /** The text, or a link when `text` has the words. Nothing is a dash. */
  readonly children?: ReactNode;
  readonly text?: string | null | undefined;
  readonly fill?: boolean;
  readonly className?: string | undefined;
}) {
  const shown = typeof children === "string" ? breakable(children.trim()) : children;
  if (!shown && !text?.trim()) return <span className="text-muted-foreground/60">—</span>;
  return (
    <span
      data-whole=""
      title={text || undefined}
      className={cn(
        "block",
        fill ? "min-w-32 [contain:inline-size] print:min-w-0" : "max-w-48",
        cutShort,
        className,
      )}
    >
      {shown || breakable(text ?? "")}
    </span>
  );
}

/** Words pasted with spaces that never break a line, with ones that do. */
export const breakable = (text: string) => text.replaceAll("\u00a0", " ");

export const cutShort =
  "truncate print:max-w-none print:overflow-visible print:whitespace-normal! print:[contain:none]";

/** For a reference of any length (a customer's PO). */
export const oneLineRoom = `block max-w-44 ${cutShort}`;

export const fillColumn = "w-full";

/** May go onto a second line on a phone, before its @. */
export const emailText = (email: string): ReactNode => {
  const at = email.lastIndexOf("@");
  return at < 1 ? (
    email
  ) : (
    <>
      {email.slice(0, at)}
      {/* It would break a line that may not wrap, too: a wide screen has none. */}
      <wbr className="md:hidden" />
      {email.slice(at)}
    </>
  );
};
