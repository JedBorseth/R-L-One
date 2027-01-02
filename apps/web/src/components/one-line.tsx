import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Text that keeps its table row on one line: cut short to its room, with all of it in the tooltip
 * (docs/ui.md, "One record, one line"). It takes what its words need, up to 12rem unless
 * `className` says otherwise.
 *
 * With `fill` it takes the room the other columns leave instead, and its own length doesn't widen
 * the table (`contain`): for the one long column of a table, whose `className` is `fillColumn`.
 *
 * A table too wide for the screen cuts it further (`data-table/fit.ts`). On paper, where nothing
 * can be hovered, it is written out whole.
 */
export function OneLine({
  children,
  text = typeof children === "string" ? children : undefined,
  fill = false,
  className,
}: {
  /** What to show: the text itself, or a link when `text` has the words. Nothing is a dash. */
  readonly children?: ReactNode;
  /** The whole text, when `children` is not simply that. */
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

/** Words pasted in with spaces that never break a line ("Example\u00a0Ltd."), with ones that do. */
export const breakable = (text: string) => text.replaceAll("\u00a0", " ");

/** Cut short on screen, written out on paper. */
export const cutShort =
  "truncate print:max-w-none print:overflow-visible print:whitespace-normal! print:[contain:none]";

/** The class of a reference that can be any length (a customer's PO), on one line and cut short. */
export const oneLineRoom = `block max-w-44 ${cutShort}`;

/** The `className` of the column that holds a `OneLine fill`. */
export const fillColumn = "w-full";

/** An email address that may go onto a second line on a phone, before its @. */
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
