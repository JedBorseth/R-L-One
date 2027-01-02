import {
  DIE_CUTTER_LABELS,
  type DieCutter,
  type DieProcess,
  MAX_DIE_PROCESSES,
  strippedByHand,
} from "@rl-one/domain/quoting";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  FieldGrid,
  InchInput,
  LineItem,
  NumberInput,
  QuoteHint,
  SelectInput,
  TextInput,
} from "../fields.tsx";
import { useOverLayout } from "../over-layout.tsx";
import { hasNoAmount, ToolingStateFields, withToolingState } from "../to-confirm.tsx";

const STRIPPING = ["0", "1", "2", "3", "4"].map((value) => ({
  value,
  label: value === "0" ? "None" : value,
}));

const without = <K extends keyof DieProcess>(p: DieProcess, ...keys: ReadonlyArray<K>) =>
  Object.fromEntries(Object.entries(p).filter(([k]) => !keys.some((x) => x === k))) as Omit<
    DieProcess,
    K
  >;

/**
 * A die cutting process for the larger quantities (docs/quoting.md, "A process for each break"):
 * short runs stay on the quote's own cutter, and each of these takes over from its quantity.
 */
export function DieProcessesFields({
  value,
  onChange,
  cutters,
  ownSheet = false,
}: {
  readonly value: ReadonlyArray<DieProcess> | undefined;
  /** Undefined when there are none, so the quote saves as it was. */
  readonly onChange: (value: ReadonlyArray<DieProcess> | undefined) => void;
  readonly cutters: ReadonlyArray<DieCutter>;
  /** Its die can run a sheet of its own size. */
  readonly ownSheet?: boolean | undefined;
}) {
  const over = useOverLayout();
  const list = value ?? [];
  const set = (next: ReadonlyArray<DieProcess>) => onChange(next.length === 0 ? undefined : next);
  const change = (i: number, next: DieProcess) => set(list.map((p, j) => (j === i ? next : p)));
  const add = () => {
    const last = Math.max(0, ...list.map((p) => p.fromQty));
    set([
      ...list,
      {
        fromQty: last > 0 ? last * 2 : 5000,
        machine: cutters[0] ?? "rotary",
        stripDiff: 0,
        die: { cost: 0, number: "" },
      },
    ]);
  };
  return (
    <div className="space-y-2">
      {list.map((p, i) => {
        const what = `Process ${i + 1}`;
        return (
          <LineItem
            key={i}
            title={`From ${p.fromQty.toLocaleString("en-CA")}: ${DIE_CUTTER_LABELS[p.machine].toLowerCase()}`}
            onRemove={() => set(list.filter((_, j) => j !== i))}
          >
            <FieldGrid cols={4}>
              <NumberInput
                aria-label={`${what} from quantity`}
                label="From quantity"
                min={1}
                value={p.fromQty}
                whole
                onChange={(v) => change(i, { ...p, fromQty: Math.max(1, Math.round(v ?? 1)) })}
              />
              <SelectInput
                aria-label={`${what} die cutter`}
                label="Runs on"
                value={p.machine}
                options={cutters.map((c) => ({ value: c, label: DIE_CUTTER_LABELS[c] }))}
                onChange={(machine) =>
                  change(i, {
                    ...p,
                    machine,
                    stripDiff: strippedByHand(machine) ? p.stripDiff : 0,
                  })
                }
              />
              {strippedByHand(p.machine) && (
                <SelectInput
                  aria-label={`${what} stripping`}
                  label="Stripping"
                  value={String(p.stripDiff)}
                  options={STRIPPING}
                  onChange={(v) => change(i, { ...p, stripDiff: Number(v) })}
                />
              )}
              <NumberInput
                aria-label={`${what} number out`}
                label="Number out"
                allowBlank
                min={0}
                placeholder="as above"
                value={p.up ?? null}
                whole
                onChange={(v) =>
                  change(i, v && v > 0 ? { ...p, up: Math.round(v) } : without(p, "up"))
                }
                hint={over.onProcess(i)}
              />
              {ownSheet && (
                <>
                  <InchInput
                    label="Its sheet size, width"
                    value={p.sheetW ?? 0}
                    onChange={(sheetW) => change(i, { ...p, sheetW })}
                  />
                  <InchInput
                    label="Its sheet size, length"
                    value={p.sheetL ?? 0}
                    onChange={(sheetL) => change(i, { ...p, sheetL })}
                  />
                </>
              )}
              <TextInput
                aria-label={`${what} die number`}
                label="Its die number"
                value={p.die.number}
                placeholder="New or existing"
                onChange={(number) => change(i, { ...p, die: { ...p.die, number } })}
              />
              <NumberInput
                toCustomer
                aria-label={`${what} new die`}
                label="Its new die"
                prefix="$"
                min={0}
                disabled={hasNoAmount(p.die)}
                value={p.die.cost}
                onChange={(cost) => change(i, { ...p, die: { ...p.die, cost: cost ?? 0 } })}
              />
              <ToolingStateFields
                what={`${what} die`}
                className="col-span-2 self-end"
                value={p.die}
                onChange={(state) => change(i, { ...p, die: withToolingState(p.die, state) })}
              />
            </FieldGrid>
          </LineItem>
        );
      })}
      {list.length > 0 && (
        <QuoteHint>
          Quantities below the first one run on the cutter above. Each process has its own die,
          billed only on an order at its quantities.
        </QuoteHint>
      )}
      {list.length < MAX_DIE_PROCESSES && (
        <Button type="button" size="xs" variant="outline" onClick={add}>
          <PlusIcon />
          Another process for larger quantities
        </Button>
      )}
    </div>
  );
}
