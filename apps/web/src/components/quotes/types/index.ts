import type { QuoteTypeId } from "@rl-one/domain";
import {
  BoxesRates,
  DiecutForm,
  PadForm,
  SlottedForm,
  SpecialtyForm,
  TrayForm,
  WrapForm,
} from "./boxes-form.tsx";
import { CustomForm, CustomRates } from "./custom-form.tsx";
import type { QuoteTypeUi, RatesEditor } from "./form-types.ts";
import { KittingForm, KittingRates } from "./kitting-form.tsx";
import { LaminationForm, LaminationRates } from "./lamination-form.tsx";
import { PartitionForm, PartitionRates } from "./partition-form.tsx";
import { SheeterForm, SheeterRates } from "./sheeter-form.tsx";

export type * from "./form-types.ts";

/** Each quote type's input form (the engine is `QUOTE_ENGINES` in @rl-one/domain/quoting). */
export const QUOTE_TYPE_UI: Readonly<Record<QuoteTypeId, QuoteTypeUi>> = {
  slotted: { Form: SlottedForm },
  pad: { Form: PadForm },
  tray: { Form: TrayForm },
  wrap: { Form: WrapForm },
  specialty: { Form: SpecialtyForm },
  diecut: { Form: DiecutForm },
  partition: { Form: PartitionForm },
  sheeter: { Form: SheeterForm },
  lamination: { Form: LaminationForm },
  kitting: { Form: KittingForm },
  custom: { Form: CustomForm },
};

/** The rates editor for each rates key (`QuoteEngine.ratesKey`). */
export const RATES_EDITORS: Readonly<Record<string, RatesEditor>> = {
  boxes: BoxesRates,
  partition: PartitionRates,
  sheeter: SheeterRates,
  lamination: LaminationRates,
  kitting: KittingRates,
  custom: CustomRates,
};
