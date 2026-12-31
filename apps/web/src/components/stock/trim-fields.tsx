import { useAtomValue } from "@effect/atom-react";
import { materialOptionLabel, TrimSettings } from "@rl-one/domain";
import { parseInches } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { stockMaterialsAtom, trimSettingsAtom } from "@/rpc/stock";

/** What Move to trim and Add trim share: the sheet's grade and size, and the cut-off. */

/** Sheet size typed in inches ("48 1/2", "48.5") as sixteenths; null when unreadable. */
export const inchesTo16ths = (text: string): number | null => {
  const inches = parseInches(text);
  return Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : null;
};

/** The trim cut-off; the one RL One starts with until it has loaded. */
export const useTrimSettings = () =>
  AsyncResult.getOrElse(
    useAtomValue(trimSettingsAtom),
    () => new TrimSettings({ minSheets: 50, minWidth16ths: null, minLength16ths: null }),
  );

/** Grade, Width and Length of the trimmed sheet, for a two-column grid. */
export function TrimSheetFields({
  materialId,
  onMaterialId,
  width,
  onWidth,
  length,
  onLength,
}: {
  readonly materialId: string;
  readonly onMaterialId: (id: string) => void;
  readonly width: string;
  readonly onWidth: (text: string) => void;
  readonly length: string;
  readonly onLength: (text: string) => void;
}) {
  const materials = AsyncResult.getOrElse(useAtomValue(stockMaterialsAtom), () => []);
  return (
    <>
      <Field className="sm:col-span-2">
        <FieldLabel htmlFor="trim-grade">Grade</FieldLabel>
        <Select value={materialId} onValueChange={onMaterialId}>
          <SelectTrigger id="trim-grade" className="w-full">
            <SelectValue placeholder="Choose the grade" />
          </SelectTrigger>
          <SelectContent>
            {materials.map((m) => (
              <SelectItem key={m.id} value={String(m.id)}>
                {materialOptionLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel htmlFor="trim-width">Width (in)</FieldLabel>
        <Input
          reads="size"
          id="trim-width"
          inputMode="decimal"
          placeholder="e.g. 40.5"
          value={width}
          onChange={(e) => onWidth(e.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="trim-length">Length (in)</FieldLabel>
        <Input
          reads="size"
          id="trim-length"
          inputMode="decimal"
          placeholder="e.g. 60"
          value={length}
          onChange={(e) => onLength(e.target.value)}
        />
      </Field>
    </>
  );
}

/** Why a lot is under the cut-off, with the tick that tracks it all the same. */
export function CutOffWarning({
  below,
  anyway,
  onAnyway,
}: {
  /** `trimBelowCutOff`; empty shows nothing. */
  readonly below: ReadonlyArray<string>;
  readonly anyway: boolean;
  readonly onAnyway: (anyway: boolean) => void;
}) {
  if (below.length === 0) return null;
  return (
    <div className="border-warning/40 bg-warning/10 grid gap-2 rounded-md border px-3 py-2 text-sm">
      <p>
        {below.join("; ")}. Small lots usually go on the trim rack, uncounted (tick{" "}
        <strong>Used rack trim</strong> on a job that uses some).
      </p>
      <div className="flex items-center gap-2">
        <Checkbox id="trim-anyway" checked={anyway} onCheckedChange={(v) => onAnyway(v === true)} />
        <label htmlFor="trim-anyway">Track it anyway</label>
      </div>
    </div>
  );
}
