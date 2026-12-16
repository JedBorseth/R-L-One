import type { ReactNode } from "react";
import { Code } from "@/components/app/page";
import { boardSizeOf, sheetSizeText } from "@/lib/units";
import { cn } from "@/lib/utils";

/**
 * A part number as staff read it. A board part leads with its sheet size in inches, width ×
 * length ("48 × 80 in"), and shows its part number muted: the zero-padded sixteenths in
 * older board part numbers ("ECT 23 B-0768x1280") read like millimetres. Any other part
 * shows its number. The size comes from `width16ths` and `length16ths` when the caller has
 * them, else from the part number.
 */
export function PartNo({
  partNo,
  width16ths,
  length16ths,
  inline = false,
  plain = false,
  className,
  children,
}: {
  readonly partNo: string;
  readonly width16ths?: number | null | undefined;
  readonly length16ths?: number | null | undefined;
  /** Size and part number on one line rather than stacked. */
  readonly inline?: boolean;
  /** Show a part that is not board as plain text rather than code. */
  readonly plain?: boolean;
  /** Classes for a part number that is not board's. */
  readonly className?: string;
  /** After the size (or the part number), e.g. " · stock". */
  readonly children?: ReactNode;
}) {
  const size = boardSize(partNo, width16ths, length16ths);
  if (size === null) {
    return (
      <>
        {plain ? partNo : <Code className={className ?? ""}>{partNo}</Code>}
        {children}
      </>
    );
  }
  return (
    <span className={cn("inline-flex", inline ? "items-baseline gap-2" : "flex-col")}>
      <span className="font-medium tabular">
        {size}
        {children}
      </span>
      <Code className="text-muted-foreground text-[11.5px] font-normal">{partNo}</Code>
    </span>
  );
}

/** A board part's sheet size, "48 × 80 in", from its sizes or its part number; else null. */
export const boardSize = (
  partNo: string | null | undefined,
  width16ths?: number | null,
  length16ths?: number | null,
) => (width16ths && length16ths ? sheetSizeText(width16ths, length16ths) : boardSizeOf(partNo));
