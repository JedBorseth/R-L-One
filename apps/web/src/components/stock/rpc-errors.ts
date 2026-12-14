import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { EntityName } from "@/lib/errors";
import { formatNumber } from "@/lib/format";

/** The tagged errors Stock and Despatch mutations can fail with. */
type MutationError =
  | { readonly _tag: "InsufficientStock"; partNo: string; requested: number; available: number }
  | { readonly _tag: "ValidationFailed"; message: string }
  | { readonly _tag: "InvalidState"; entity: string; key: string; message: string }
  | { readonly _tag: "NotFound"; entity: string; key: string }
  | { readonly _tag: "UnknownReference"; field: string; value: string }
  | { readonly _tag: "AlreadyExists"; entity: string; key: string }
  | {
      readonly _tag: "OverShipment";
      orderNo: number;
      lineNo: number;
      requested: number;
      allowed: number;
      overUnderPct: number;
    };

const fieldNames: Record<string, string> = {
  reasonCode: "reason code",
  locationCode: "location",
  palletTypeCode: "pallet type",
  taxCode: "tax code",
  priceUnitCode: "price unit",
};

/** "lines[2].taxCode" -> "Line 3: ... tax code"; plain fields by their name. */
const fieldPhrase = (field: string, value: string) => {
  const line = /^lines\[(\d+)\]\.(\w+)$/.exec(field);
  if (line) {
    const name = fieldNames[line[2] ?? ""] ?? line[2];
    return `Line ${Number(line[1]) + 1}: “${value}” is not a known ${name}.`;
  }
  return `“${value}” is not a known ${fieldNames[field] ?? field}.`;
};

/** A sentence a person can act on, from a failed mutation's cause. */
export function mutationErrorMessage(cause: Cause.Cause<unknown>): string {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause)) as MutationError | undefined;
  switch (error?._tag) {
    case "InsufficientStock":
      return `Not enough stock of ${error.partNo}: ${formatNumber(error.requested)} asked for, ${formatNumber(error.available)} available.`;
    case "ValidationFailed":
      return error.message.endsWith(".") ? error.message : `${error.message}.`;
    case "InvalidState":
      return `${EntityName(error.entity)} ${error.key}: ${error.message}`;
    case "NotFound":
      return `${EntityName(error.entity)} ${error.key} no longer exists. Refresh and try again.`;
    case "UnknownReference":
      return fieldPhrase(error.field, error.value);
    case "AlreadyExists":
      return `${EntityName(error.entity)} ${error.key} already exists.`;
    case "OverShipment":
      return `Line ${error.orderNo}/${error.lineNo} can ship at most ${formatNumber(error.allowed)} more: the order quantity plus the ${formatNumber(error.overUnderPct)}% over/under allowance. ${formatNumber(error.requested)} is too many.`;
    default:
      return "Something went wrong on the server. Try again in a moment.";
  }
}
