import type { CreditStatus, CustomerAccountType, OnboardingCheck } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { entityName } from "@/lib/errors";

/** How each credit status reads on screen. */
export const creditStatusMeta: Record<
  CreditStatus,
  { readonly label: string; readonly tone: Tone; readonly hint: string }
> = {
  clear: { label: "Clear", tone: "success", hint: "Trading normally" },
  refer: { label: "Refer", tone: "warning", hint: "Check with accounts before accepting orders" },
  limit_exceeded: {
    label: "Over limit",
    tone: "serious",
    hint: "Balance is over the credit limit",
  },
  pro_forma: { label: "Pro forma", tone: "info", hint: "Pays before goods are despatched" },
  new_or_closed: { label: "New / closed", tone: "neutral", hint: "No credit account open" },
  on_stop: { label: "On stop", tone: "critical", hint: "Orders and despatch are refused" },
};

export const creditStatuses = Object.keys(creditStatusMeta) as ReadonlyArray<CreditStatus>;

export const creditStatusOptions: ReadonlyArray<FacetOption> = creditStatuses.map((value) => ({
  value,
  label: creditStatusMeta[value].label,
}));

export const accountTypeMeta: Record<
  CustomerAccountType,
  { readonly label: string; readonly tone: Tone }
> = {
  customer: { label: "Customer", tone: "neutral" },
  prospect: { label: "Prospect", tone: "info" },
};

export const accountTypeOptions: ReadonlyArray<FacetOption> = [
  { value: "customer", label: "Customer" },
  { value: "prospect", label: "Prospect" },
];

export function CreditStatusBadge({ status }: { readonly status: CreditStatus }) {
  const meta = creditStatusMeta[status];
  return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>;
}

export function AccountTypeBadge({ type }: { readonly type: CustomerAccountType }) {
  const meta = accountTypeMeta[type];
  return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>;
}

/**
 * Marks a cash account wherever staff take or handle its orders. What a cash account
 * changes (pay before despatch?) is still open (go-live questionnaire A14).
 */
export function CashAccountBadge() {
  return <StatusBadge tone="warning">Cash account</StatusBadge>;
}

export const onboardingCheckLabels: Record<OnboardingCheck, string> = {
  new_customer_form: "New customer form",
  credit_application: "Credit application",
};

/** The tagged error a failed mutation carries, if it failed with one. */
export const failureOf = <A, E>(exit: Exit.Exit<A, E>): E | undefined =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

/** Friendly wording for reference-table fields named in `UnknownReference`. */
const fieldLabels: Record<string, string> = {
  repCode: "rep",
  salesCoordinatorCode: "sales coordinator",
  areaCode: "area",
  classificationCode: "classification",
  marketCode: "market",
  sectorCode: "sector",
  enquirySourceCode: "enquiry source",
  deliveryCode: "delivery code",
  zoneCode: "zone",
  taxCode: "tax code",
  currencyCode: "currency",
  taskTypeCode: "task type",
  "followUp.taskTypeCode": "task type",
  outcomeCode: "outcome",
};

/** A sentence for the tagged errors the customer RPCs return. */
export const describeCustomerError = (error: unknown): string => {
  const tag =
    error && typeof error === "object" && "_tag" in error ? String(error._tag) : undefined;
  const e = error as Record<string, unknown>;
  switch (tag) {
    case "CustomerCodeTaken":
    case "AlreadyExists":
      return "That account code is already taken";
    case "QuoteCodeTaken":
      return `${String(e.quoteCode)} is already on ${String(e.customerCode)}'s quotes: pick other letters`;
    case "CustomerNotFound":
      return "This account no longer exists";
    case "ProspectChecksMissing":
      return `Not recorded yet: ${(e.missing as ReadonlyArray<OnboardingCheck>)
        .map((check) => onboardingCheckLabels[check].toLowerCase())
        .join(" and ")}`;
    case "UnknownReference":
      return `“${String(e.value)}” isn't a ${fieldLabels[String(e.field)] ?? String(e.field)} code that's set up`;
    case "InvalidState":
    case "ValidationFailed":
      return String(e.message);
    case "NotFound":
      return `That ${entityName(e.entity)} no longer exists`;
    default:
      return "Something went wrong. Try again in a moment.";
  }
};
