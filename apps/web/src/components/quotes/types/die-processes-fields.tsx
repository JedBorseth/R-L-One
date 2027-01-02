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
import { countOf, positive, rowsOf, within } from "./fields-of.ts";
import { withOptional } from "./flags.ts";

const STRIPPING = ["None", "1", "2", "3", "4"].map((label, i) => ({ value: String(i), label }));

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
  const rows = rowsOf(list, (next) => onChange(next.length === 0 ? undefined : next));
  const add = () => {
    const last = Math.max(0, ...list.map((p) => p.fromQty));
    rows.add({
      fromQty: last > 0 ? last * 2 : 5000,
      machine: cutters[0] ?? "rotary",
      stripDiff: 0,
      die: { cost: 0, number: "" },
    });
  };
  return (
    <div className="space-y-2">
      {list.map((p, i) => {
        const what = `Process ${i + 1}`;
        const f = rows.fields(i);
        const die = within(f, "die");
        return (
          <LineItem
            key={i}
            title={`From ${p.fromQty.toLocaleString("en-CA")}: ${DIE_CUTTER_LABELS[p.machine].toLowerCase()}`}
            onRemove={rows.onRemove(i)}
          >
            <FieldGrid cols={4}>
              <NumberInput
                aria-label={`${what} from quantity`}
                label="From quantity"
                min={1}
                value={p.fromQty}
                whole
                onChange={(v) => f.set({ fromQty: countOf(v) })}
              />
              <SelectInput
                aria-label={`${what} die cutter`}
                label="Runs on"
                value={p.machine}
                options={cutters.map((c) => ({ value: c, label: DIE_CUTTER_LABELS[c] }))}
                onChange={(machine) =>
                  f.set({ machine, stripDiff: strippedByHand(machine) ? p.stripDiff : 0 })
                }
              />
              {strippedByHand(p.machine) && (
                <SelectInput
                  aria-label={`${what} stripping`}
                  label="Stripping"
                  value={String(p.stripDiff)}
                  options={STRIPPING}
                  onChange={(v) => f.set({ stripDiff: Number(v) })}
                />
              )}
              <NumberInput
                aria-label={`${what} number out`}
                label="Number out"
                placeholder="as above"
                whole
                hint={over.onProcess(i)}
                {...f.orBlank("up")}
                onChange={(v) => rows.replace(i, withOptional(p, "up", positive(v) ?? undefined))}
              />
              {ownSheet && (
                <>
                  <InchInput
                    label="Its sheet size, width"
                    {...f.of("sheetW")}
                    value={p.sheetW ?? 0}
                  />
                  <InchInput
                    label="Its sheet size, length"
                    {...f.of("sheetL")}
                    value={p.sheetL ?? 0}
                  />
                </>
              )}
              <TextInput
                aria-label={`${what} die number`}
                label="Its die number"
                placeholder="New or existing"
                {...die.of("number")}
              />
              <NumberInput
                toCustomer
                aria-label={`${what} new die`}
                label="Its new die"
                prefix="$"
                disabled={hasNoAmount(p.die)}
                {...die.num("cost")}
              />
              <ToolingStateFields
                what={`${what} die`}
                className="col-span-2 self-end"
                value={p.die}
                onChange={(state) => f.set({ die: withToolingState(p.die, state) })}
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
        <Button size="xs" variant="outline" onClick={add}>
          <PlusIcon />
          Another process for larger quantities
        </Button>
      )}
    </div>
  );
}
