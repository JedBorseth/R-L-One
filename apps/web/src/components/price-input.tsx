import { HOME_CURRENCY } from "@rl-one/domain";
import { type ComponentProps, type ReactNode, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { typeInto } from "@/components/ui/plain-input";
import { CAD_DECIMALS, readNumber } from "@/lib/format";
import { convertedPrice, currencySign, type PriceTwin, twinRateText } from "@/lib/price-twin";
import { cn } from "@/lib/utils";

/**
 * A price box. With a `twin`, it is two linked boxes, one for each currency: typing in either
 * fills in the other at the rate, and only the first box's currency is kept. Leaving the second
 * shows what the kept price really comes to, so a rounded cent is seen. The second box types into
 * the first, so whatever the screen does with a typed price happens for both.
 */
export function PriceInput({
  twin,
  decimals = 4,
  least,
  stacked = false,
  twinCell,
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, "ref" | "defaultValue"> & {
  readonly twin: PriceTwin | null;
  /** The decimals the price is kept to. */
  readonly decimals?: number | undefined;
  /** The decimals the second box always shows; left out, as many as cents need. */
  readonly least?: number | undefined;
  /** `data-cell` of the second box, for a table that moves between its boxes by it. */
  readonly twinCell?: string | undefined;
  /** One box above the other, for a table's column; else they are side by side where they fit. */
  readonly stacked?: boolean;
}) {
  const own = useRef<HTMLInputElement>(null);
  /** What is being typed in the second box; null when it is not being typed in. */
  const [draft, setDraft] = useState<string | null>(null);
  /** The second box is typing into the first, not somebody. */
  const crossing = useRef(false);
  if (twin === null) return <Input className={className} {...props} />;

  const tell = (type: "focusin" | "focusout") =>
    own.current?.dispatchEvent(new FocusEvent(type, { bubbles: true }));
  const label = props["aria-label"];
  const other = currencySign(twin.other);
  // A Canadian price beside a US one is worked out from it: 3 decimals say enough.
  const beside = twin.other === HOME_CURRENCY ? Math.min(decimals, CAD_DECIMALS) : decimals;
  return (
    <span className={cn("flex min-w-0 gap-1.5", stacked ? "w-fit flex-col gap-1" : "flex-wrap")}>
      <Boxed sign={currencySign(twin.own)}>
        <Input
          {...props}
          ref={own}
          className={cn(className, "min-w-28 pl-9")}
          onChange={(e) => {
            // Typed here: a price the second box could not read no longer stands.
            if (!crossing.current) setDraft(null);
            props.onChange?.(e);
          }}
        />
      </Boxed>
      <Boxed sign={other}>
        <Input
          type={props.type}
          reads={props.reads}
          step={props.type === "number" ? "any" : undefined}
          min={props.min}
          inputMode="decimal"
          autoComplete="off"
          disabled={props.disabled}
          readOnly={props.readOnly}
          aria-invalid={props["aria-invalid"]}
          aria-label={label ? `${label}, in ${other}` : `The same price in ${other}`}
          title={twinRateText(twin)}
          data-cell={twinCell}
          placeholder={convertedPrice(props.placeholder, twin.per, beside)}
          className={cn(className, "min-w-28 pl-9")}
          value={draft ?? convertedPrice(props.value, twin.per, beside, least)}
          onFocus={() => tell("focusin")}
          onChange={(e) => {
            const text = e.target.value;
            setDraft(text);
            if (own.current === null) return;
            // What is not a number goes across as typed, for the screen to refuse as it does.
            crossing.current = true;
            typeInto(
              own.current,
              readNumber(text) === null ? text : convertedPrice(text, 1 / twin.per, decimals),
            );
            crossing.current = false;
          }}
          onBlur={() => {
            setDraft(null);
            tell("focusout");
          }}
          onKeyDown={(e) => {
            // A box that goes back to its saved price on Escape does so for both.
            if (e.key === "Escape") setDraft(null);
            props.onKeyDown?.(e);
          }}
        />
      </Boxed>
    </span>
  );
}

function Boxed({ sign, children }: { readonly sign: string; readonly children: ReactNode }) {
  return (
    <span className="relative flex min-w-28 flex-1 items-center">
      <span className="text-muted-foreground pointer-events-none absolute left-2 text-xs">
        {sign}
      </span>
      {children}
    </span>
  );
}
