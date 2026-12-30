import { useAtomValue } from "@effect/atom-react";
import type { QuoteDescription } from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { RulerIcon } from "lucide-react";
import { SpecLink } from "@/components/links";
import { useSettled } from "@/hooks/use-settled";
import { sameSizeItemsAtom } from "@/rpc/specs";

/** How many items the hint names before it only says there are more. */
const NAMED = 3;

const toSixteenths = (inches: number) => Math.round(inches * 16);

/**
 * "Items of this size exist already", beside the prices: a box made before may only need
 * ordering again. This customer's items come first. Says nothing when there are none, and when
 * the job has no box size.
 */
export function SameSizeItems({
  dims,
  customerCode,
}: {
  readonly dims: QuoteDescription["dims"];
  readonly customerCode: string | null;
}) {
  // Typed sizes settle before they are looked up.
  const size = useSettled(
    dims && dims.length > 0 && dims.width > 0
      ? {
          length16ths: toSixteenths(dims.length),
          width16ths: toSixteenths(dims.width),
          depth16ths: toSixteenths(dims.depth),
        }
      : null,
    600,
  );
  return size && <Found size={size} customerCode={customerCode} />;
}

function Found({
  size,
  customerCode,
}: {
  readonly size: {
    readonly length16ths: number;
    readonly width16ths: number;
    readonly depth16ths: number;
  };
  readonly customerCode: string | null;
}) {
  const result = useAtomValue(sameSizeItemsAtom(size));
  if (!AsyncResult.isSuccess(result) || result.value.length === 0) return null;
  const items = result.value.map((m) => m.spec);
  const own = items.filter((s) => s.customerCode === customerCode);
  const named = [...own, ...items.filter((s) => s.customerCode !== customerCode)].slice(0, NAMED);
  return (
    // One line, however many there are: a slotted quote has to fit a 900-pixel screen.
    <section
      aria-label="Same size items"
      className="bg-muted/50 flex items-center gap-2 rounded-md px-2.5 py-1 text-xs"
    >
      <RulerIcon className="size-3.5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 truncate">
        {items.length === 1 ? "An item of this size exists: " : "Items of this size exist: "}
        {named.map((s, i) => (
          <span key={s.specNo}>
            {i > 0 && ", "}
            <SpecLink specNo={s.specNo} /> ({s.customerCode})
          </span>
        ))}
        {items.length > NAMED && " and more"}
      </p>
      <Link
        to="/specs/by-size"
        search={{
          l: String(size.length16ths / 16),
          w: String(size.width16ths / 16),
          d: String(size.depth16ths / 16),
          tol: "0",
        }}
        className="shrink-0 underline underline-offset-2"
      >
        See same size items
      </Link>
    </section>
  );
}
