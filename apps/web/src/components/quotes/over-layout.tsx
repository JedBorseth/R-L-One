import { layoutFitsText, type OverLayout } from "@rl-one/domain/quoting";
import { createContext, type ReactNode, useContext } from "react";

/** The numbers a sheet on the quote being written that are more than their layout holds. */
export const OverLayouts = createContext<ReadonlyArray<OverLayout>>([]);

/**
 * What the box a number a sheet is typed in says when the layout can't hold it, "The layout fits
 * 3 a sheet"; undefined when it can. `key` is the box's (`OverLayout.key`).
 */
export function useOverLayout() {
  const all = useContext(OverLayouts);
  const text = (over: OverLayout | undefined): ReactNode =>
    over && (
      <span role="status" className="text-warning-ink font-medium">
        {layoutFitsText(over)}
      </span>
    );
  return {
    /** For a box of the quote's own: only while the number in it is the one that is over. */
    at: (key: string, typed: number | null) =>
      text(all.find((o) => o.process === undefined && o.key === key && o.typed === typed)),
    /** For the number out of a die cutting process, counted from 0. */
    onProcess: (process: number) => text(all.find((o) => o.process === process)),
  };
}
