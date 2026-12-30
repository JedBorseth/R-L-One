import type { QuoteTypeId } from "@rl-one/domain";
import {
  BoxesRates,
  BoxPricing,
  BoxShipping,
  BoxStockSheets,
  DiecutForm,
  PadForm,
  SlottedForm,
  SpecialtyForm,
  TrayForm,
  WrapForm,
} from "./boxes-form.tsx";
import { CustomForm, CustomPricing, CustomRates } from "./custom-form.tsx";
import { CustomLaminationForm } from "./custom-lamination-form.tsx";
import type { QuoteTypeUi, RatesEditor } from "./form-types.ts";
import { KittingForm, KittingPricing, KittingRates } from "./kitting-form.tsx";
import { LaminationForm, LaminationPricing, LaminationRates } from "./lamination-form.tsx";
import {
  PartitionForm,
  PartitionPricing,
  PartitionRates,
  PartitionStockSheets,
} from "./partition-form.tsx";
import { PartitionShipping } from "./partition-pallet.tsx";
import { PiecesPerPallet } from "./pieces-per-pallet.tsx";
import { RollForm, RollPricing } from "./roll-form.tsx";
import { SheeterForm, SheeterPricing, SheeterRates } from "./sheeter-form.tsx";

export type * from "./form-types.ts";

/** What every box type shares beside its form. */
const box = { Pricing: BoxPricing, Shipping: BoxShipping, StockSheets: BoxStockSheets };

/** Each quote type's input form (the engine is `QUOTE_ENGINES` in @rl-one/domain/quoting). */
export const QUOTE_TYPE_UI: Readonly<Record<QuoteTypeId, QuoteTypeUi>> = {
  slotted: { Form: SlottedForm, ...box },
  pad: { Form: PadForm, ...box },
  tray: { Form: TrayForm, ...box },
  wrap: { Form: WrapForm, ...box },
  specialty: { Form: SpecialtyForm, ...box },
  diecut: { Form: DiecutForm, ...box },
  partition: {
    Form: PartitionForm,
    Pricing: PartitionPricing,
    Shipping: PartitionShipping,
    StockSheets: PartitionStockSheets,
  },
  sheeter: { Form: SheeterForm, Pricing: SheeterPricing, Shipping: PiecesPerPallet },
  roll: { Form: RollForm, Pricing: RollPricing, Shipping: PiecesPerPallet },
  lamination: { Form: LaminationForm, Pricing: LaminationPricing, Shipping: PiecesPerPallet },
  custom_lamination: {
    Form: CustomLaminationForm,
    Pricing: LaminationPricing,
    Shipping: PiecesPerPallet,
  },
  kitting: { Form: KittingForm, Pricing: KittingPricing, Shipping: PiecesPerPallet },
  custom: { Form: CustomForm, Pricing: CustomPricing, Shipping: PiecesPerPallet },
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
