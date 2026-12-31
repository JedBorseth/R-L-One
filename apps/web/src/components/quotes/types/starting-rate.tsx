import { ChevronDownIcon } from "lucide-react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";

/**
 * A rate nobody has entered still holds the round figure RL One came with. Each one is marked
 * in the editor, and the card counts them, so what is left to fill in is one line, not a hunt.
 */

const Counted = createContext<{ readonly add: (by: 1 | -1) => void }>({ add: () => {} });

/** Under a rate that is still the figure RL One came with. */
export function StartingRate({ children }: { readonly children?: ReactNode }) {
  const { add } = useContext(Counted);
  useEffect(() => {
    add(1);
    return () => add(-1);
  }, [add]);
  return (
    <span data-starting-rate className="text-warning-ink text-[11px] leading-tight">
      {children}
      {children ? " · " : null}starting figure
    </span>
  );
}

/** A rate's hint: its own, with the mark when it is still `start`. */
export const startingHint = (value: unknown, start: unknown, hint?: string): ReactNode =>
  value === start ? <StartingRate>{hint}</StartingRate> : hint;

/** Counts the marks inside it, and says how many are left above them. */
export function StartingRates({
  card,
  children,
}: {
  readonly card: RefObject<HTMLElement | null>;
  readonly children: ReactNode;
}) {
  const [count, setCount] = useState(0);
  const at = useRef(-1);
  const counted = useMemo(() => ({ add: (by: 1 | -1) => setCount((n) => n + by) }), []);
  const next = () => {
    const marks = card.current?.querySelectorAll<HTMLElement>("[data-starting-rate]") ?? [];
    if (marks.length === 0) return;
    at.current = (at.current + 1) % marks.length;
    marks[at.current]?.scrollIntoView({ block: "center", inline: "center" });
  };
  return (
    <Counted.Provider value={counted}>
      {count > 0 && (
        <p className="bg-warning-soft text-warning-ink mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-2 text-sm">
          <span>
            {count === 1
              ? "1 figure is still the one RL One came with, not your own."
              : `${count} figures are still the ones RL One came with, not your own.`}{" "}
            Each is marked “starting figure”.
          </span>
          <Button type="button" variant="outline" size="xs" onClick={next}>
            <ChevronDownIcon />
            Show the next one
          </Button>
        </p>
      )}
      {children}
    </Counted.Provider>
  );
}
