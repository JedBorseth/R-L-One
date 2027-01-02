import { useAtomValue } from "@effect/atom-react";
import { TrimSettings, trimBelowCutOff } from "@rl-one/domain";
import { parseInches } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FieldBox, InputField } from "@/components/field-box";
import { Checkbox } from "@/components/ui/checkbox";
import { trimSettingsAtom } from "@/rpc/stock";
import { GradePicker } from "./grade-picker";

/** What Move to trim and Add trim share: the sheet's grade and size, and the cut-off. */

/** Sheet size typed in inches ("48 1/2", "48.5") as sixteenths; null when unreadable. */
export const inchesTo16ths = (text: string): number | null => {
  const inches = parseInches(text);
  return Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : null;
};

/** The sheet as a trim form holds it: the grade's id, the sizes and the count as typed. */
export interface TrimSheet {
  readonly materialId: string;
  readonly width: string;
  readonly length: string;
  readonly quantity: string;
  /** Tracked though it is under the cut-off. */
  readonly anyway: boolean;
}

/** What the trim form holds says, against the cut-off. */
export function useTrimSheet({ materialId, width, length, quantity, anyway }: TrimSheet) {
  // The cut-off RL One starts with until it has loaded.
  const settings = AsyncResult.getOrElse(
    useAtomValue(trimSettingsAtom),
    () => new TrimSettings({ minSheets: 50, minWidth16ths: null, minLength16ths: null }),
  );
  const width16ths = inchesTo16ths(width);
  const length16ths = inchesTo16ths(length);
  const size = width16ths !== null && length16ths !== null ? { width16ths, length16ths } : null;
  const sheets = Number(quantity);
  const isCount = Number.isInteger(sheets) && sheets > 0;
  const below = size && isCount ? trimBelowCutOff(settings, { quantity: sheets, ...size }) : [];
  return {
    size,
    below,
    minSheets: settings.minSheets,
    /** The lot to save, or what is wrong with it; `kind` is the word for its sheets. */
    read: (kind: "" | "trimmed ") => {
      if (!materialId) return `Choose the grade of the ${kind}sheets.`;
      if (width16ths === null) return `Enter the ${kind}width in inches, e.g. 40.5.`;
      if (length16ths === null) return `Enter the ${kind}length in inches, e.g. 60.`;
      if (!isCount) return `Enter how many ${kind}sheets, a whole number.`;
      return { materialId: Number(materialId), width16ths, length16ths, quantity: sheets };
    },
    cutOffProblem:
      below.length > 0 && !anyway
        ? "Under the cut-off: tick “Track it anyway”, or put it on the trim rack."
        : null,
    accepted: below.length > 0 ? { acceptBelowCutOff: true } : {},
  };
}

/** Grade, Width and Length of the trimmed sheet, for a two-column grid. */
export function TrimSheetFields({
  sheet,
  put,
}: {
  readonly sheet: TrimSheet;
  readonly put: (changed: Partial<TrimSheet>) => void;
}) {
  return (
    <>
      <FieldBox id="trim-grade" label="Grade" className="sm:col-span-2">
        <GradePicker
          id="trim-grade"
          value={sheet.materialId}
          onChange={(materialId) => put({ materialId })}
        />
      </FieldBox>
      <InputField
        id="trim-width"
        label="Width (in)"
        reads="size"
        inputMode="decimal"
        placeholder="e.g. 40.5"
        value={sheet.width}
        onValue={(width) => put({ width })}
      />
      <InputField
        id="trim-length"
        label="Length (in)"
        reads="size"
        inputMode="decimal"
        placeholder="e.g. 60"
        value={sheet.length}
        onValue={(length) => put({ length })}
      />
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
