import { type CuttingDie, intText, type SheeterChip } from "@rl-one/domain/quoting";
import type { ComponentProps, ReactNode, SVGProps } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { NumberInput, Segmented } from "../fields.tsx";
import { hasNoAmount, ToolingStateFields, withToolingState } from "../to-confirm.tsx";
import { DieNumberInput } from "./die-number-input.tsx";
import { fieldsOf, positive } from "./fields-of.ts";

/** Pieces the quote types' forms share. */

/** What the sizes typed come to, under them: a muted line. */
export function LiveLine({ children }: { readonly children: ReactNode }) {
  return (
    <p className="bg-muted/60 rounded-md px-2.5 py-1.5 text-xs leading-relaxed tabular-nums">
      {children}
    </p>
  );
}

/** `LiveLine` for more than a line: its figures stand out. */
export function Live({ children }: { readonly children: ReactNode }) {
  return (
    <div className="bg-muted/60 text-muted-foreground rounded-lg px-3 py-2 text-xs leading-relaxed [&_b]:text-foreground [&_b]:font-semibold [&_b]:tabular-nums">
      {children}
    </div>
  );
}

/** A part of a section that starts closed. */
export function Fold({
  title,
  className,
  children,
}: {
  readonly title: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <details className={className}>
      <summary className="cursor-pointer text-sm font-medium">{title}</summary>
      <div className="mt-3 space-y-3">{children}</div>
    </details>
  );
}

/** A choice of how hard something is: `levels` names each, counted from `from`. */
export function LevelPicker({
  label,
  levels,
  from = 0,
  value,
  onChange,
}: {
  readonly label: string;
  readonly levels: ReadonlyArray<string>;
  readonly from?: number;
  readonly value: number;
  readonly onChange: (level: number) => void;
}) {
  return (
    <Segmented
      label={label}
      value={String(value)}
      options={levels.map((name, i) => ({ value: String(i + from), label: name }))}
      onChange={(v) => onChange(Number(v))}
    />
  );
}

/** Times the gluing cost. */
export function GluingDifficulty(
  props: Pick<ComponentProps<typeof LevelPicker>, "value" | "onChange">,
) {
  return (
    <LevelPicker label="Gluing difficulty" levels={["1", "2", "3", "4"]} from={1} {...props} />
  );
}

/** The roll stock on Quoting rates, to fill in a quote's from. */
export function RollStockButtons({
  chips,
  picked,
  onPick,
}: {
  readonly chips: ReadonlyArray<SheeterChip>;
  /** The material's name. */
  readonly picked: string;
  readonly onPick: (chip: SheeterChip) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {chips.map((c) => (
        <Button
          key={c.label}
          size="sm"
          variant={picked === c.label ? "secondary" : "ghost"}
          aria-pressed={picked === c.label}
          onClick={() => onPick(c)}
        >
          {c.label}
        </Button>
      ))}
    </div>
  );
}

/** A button that reads as a link, in the line under a box. */
export function HintLink(props: ComponentProps<typeof Button>) {
  return <Button variant="link" size="xs" className="h-auto p-0 text-[11px]" {...props} />;
}

/** The quantity per pallet, and the way back to the worked-out one; 0 is none typed. */
export function PerPalletInput({
  value,
  worked,
  onChange,
  ...input
}: {
  readonly value: number;
  readonly worked: number;
  readonly onChange: (perPallet: number) => void;
} & Pick<ComponentProps<typeof NumberInput>, "className" | "whole">) {
  const typed = value > 0;
  return (
    <NumberInput
      label="Qty per pallet"
      allowBlank
      min={0}
      value={typed ? value : null}
      placeholder={worked > 0 ? `auto ${intText(worked)}` : "auto"}
      onChange={(v) => onChange(positive(v) ?? 0)}
      hint={
        typed ? (
          <HintLink onClick={() => onChange(0)}>
            Use the worked-out {worked > 0 ? intText(worked) : "quantity"}
          </HintLink>
        ) : undefined
      }
      {...input}
    />
  );
}

/** The die: its number, new or existing, and a new one's one-time cost. */
export function DieFields({
  die,
  onChange,
  numberClass,
  costClass,
}: {
  readonly die: CuttingDie;
  readonly onChange: (die: CuttingDie) => void;
  readonly numberClass?: string;
  readonly costClass?: string;
}) {
  const f = fieldsOf(die, (patch) => onChange({ ...die, ...patch }));
  return (
    <>
      <DieNumberInput label="Die number" className={numberClass} {...f.of("number")} />
      <NumberInput
        toCustomer
        label="New die (one-time)"
        className={costClass}
        prefix="$"
        disabled={hasNoAmount(die)}
        {...f.num("cost")}
      />
      <ToolingStateFields
        what="New die"
        className={cn("self-end", costClass)}
        value={die}
        onChange={(state) => onChange(withToolingState(die, state))}
      />
    </>
  );
}

/** A rectangle of a drawing from above, its edge as thick whatever the drawing's scale. */
export function Shape({
  opacity,
  ...rect
}: { readonly opacity: number } & SVGProps<SVGRectElement>) {
  return (
    <rect
      fill="currentColor"
      fillOpacity={opacity}
      stroke="currentColor"
      strokeWidth={1}
      vectorEffect="non-scaling-stroke"
      {...rect}
    />
  );
}
