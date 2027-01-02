import type { BoardSpec } from "@rl-one/domain";
import type { ComponentProps } from "react";
import { BoardPicker } from "../board-picker.tsx";
import { NumberInput } from "../fields.tsx";
import { positive } from "./fields-of.ts";

interface BoardFields {
  readonly board: BoardSpec;
  readonly msfOverride: number | null;
}

/**
 * The board of a box, piece or layer, with its typed price beside the picker's first row, label
 * and all, so the two take no more height than the picker. The picker's first row keeps clear of
 * it and wraps instead. On a narrow form the price goes under the picker.
 */
export function BoardAndPrice({
  of,
  onChange,
  zeroIsPrice = false,
  placeholder = "book",
  ...picker
}: {
  readonly of: BoardFields & { readonly boardSupplied?: true };
  readonly onChange: (patch: Partial<BoardFields>) => void;
  /** 0 is a price, not a blank. */
  readonly zeroIsPrice?: boolean;
  readonly placeholder?: string;
} & Pick<
  ComponentProps<typeof BoardPicker>,
  "ctx" | "msf" | "sheet" | "label" | "readOnly" | "hex"
>) {
  return (
    <div className="relative flex min-w-0 flex-col gap-2">
      <div className="min-w-0 [&_[role=status]]:px-2.5 [&_[role=status]]:py-1 [&_[role=status]]:text-[13px] [&_[role=status]]:leading-5 @xl/quote-form:[&>div>div:first-of-type]:pr-42">
        <BoardPicker
          value={of.board}
          onChange={(board) => onChange({ board })}
          supplied={of.boardSupplied === true}
          compact
          {...picker}
        />
      </div>
      <div className="w-32 @xl/quote-form:absolute @xl/quote-form:top-0 @xl/quote-form:right-0 @xl/quote-form:w-auto @xl/quote-form:[&>div]:flex-row @xl/quote-form:[&>div]:items-center @xl/quote-form:[&>div]:gap-2! @xl/quote-form:[&_input]:w-22">
        {!of.board.custom && (
          <NumberInput
            label="Your $/MSF"
            prefix="$"
            allowBlank
            min={0}
            value={of.msfOverride}
            placeholder={placeholder}
            onChange={(v) => onChange({ msfOverride: zeroIsPrice ? v : positive(v) })}
          />
        )}
      </div>
    </div>
  );
}
