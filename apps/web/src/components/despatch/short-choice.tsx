import type { DraftDespatchLine } from "@rl-one/domain";
import { useId } from "react";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { formatNumber } from "@/lib/format";
import { BilledAheadShort } from "./billed-ahead-short";

/** What becomes of the rest of a line that ships short: it follows, or it never ships. */
export type Rest = "follows" | "closed";

/** What was said of the rest when the line was drafted; undefined when nobody was asked. */
export const draftedRest = (
  line: Pick<DraftDespatchLine, "completeLine" | "restFollows">,
): Rest | undefined =>
  line.completeLine ? "closed" : line.restFollows === true ? "follows" : undefined;

/** What there is to bring the rest of a line that ships short. */
export interface RestSource {
  /** How many are left to ship after this. */
  readonly short: number;
  /** How many more could ship from stock after this. */
  readonly inStock: number;
  /** The job still open that makes the line; null with none. */
  readonly jobNo: number | null;
  /** The PO still to bring it; null with none. */
  readonly poNo: number | null;
}

/** What will bring the rest, or that nothing will: the shipper's reason to pick one or the other. */
export const restText = ({ short, inStock, jobNo, poNo }: RestSource): string => {
  const more = Math.min(inStock, short);
  const stock =
    more <= 0
      ? null
      : more >= short
        ? `${short === 1 ? "it is" : "they are"} in stock`
        : `${formatNumber(more)} of them ${more === 1 ? "is" : "are"} in stock`;
  if (stock !== null && more >= short) return stock;
  const coming =
    jobNo !== null
      ? `job ${jobNo} is still open`
      : poNo !== null
        ? `PO ${poNo} is still to come`
        : null;
  if (coming !== null) return stock === null ? coming : `${stock}, and ${coming}`;
  return stock === null
    ? "nothing is making them yet"
    : `${stock}, and nothing is making the others yet`;
};

/** What to say when a line ships short and nobody said what becomes of the rest. */
export const restUnanswered = (lineRef: string, short: number) =>
  `Line ${lineRef} ships ${formatNumber(short)} short: say whether the rest will follow or the line closes.`;

/**
 * Asks what becomes of the rest of a line that ships short. Neither answer is picked for the
 * shipper: a line left open by accident keeps its order open and its customer waiting, and one
 * closed by accident never gets its goods. `note` says where an answer already given came from.
 */
export function ShortChoice({
  lineRef,
  source,
  value,
  onChange,
  billedAhead,
  shipping,
  note,
}: {
  readonly lineRef: string;
  readonly source: RestSource;
  readonly value: Rest | undefined;
  readonly onChange: (value: Rest) => void;
  /** As `BilledAheadShort` takes them. */
  readonly billedAhead: number;
  readonly shipping: number;
  readonly note?: string | undefined;
}) {
  const id = useId();
  const short = formatNumber(source.short);
  return (
    <div className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3.5 py-3 text-sm">
      <p className="font-medium">
        {short} short{note === undefined ? "" : ` (${note})`}
      </p>
      <RadioGroup
        aria-label={`The ${short} line ${lineRef} ships short`}
        value={value ?? ""}
        onValueChange={(next) => onChange(next as Rest)}
        className="gap-2"
      >
        <div className="flex items-start gap-2">
          <RadioGroupItem id={`${id}-follows`} value="follows" className="mt-0.5" />
          <Label htmlFor={`${id}-follows`} className="block font-normal">
            The rest will follow: {restText(source)}
          </Label>
        </div>
        <div className="flex items-start gap-2">
          <RadioGroupItem id={`${id}-closed`} value="closed" className="mt-0.5" />
          <Label htmlFor={`${id}-closed`} className="block font-normal">
            Close the line {short} short: the rest never ships
          </Label>
        </div>
      </RadioGroup>
      {value === "closed" && <BilledAheadShort billedAhead={billedAhead} shipping={shipping} />}
    </div>
  );
}
