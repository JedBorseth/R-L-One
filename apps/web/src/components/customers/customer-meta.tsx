import type {
  CreditStatus,
  Customer,
  CustomerAccountType,
  OnboardingCheck,
  PipelineStage,
  TaxProblem,
} from "@rl-one/domain";
import { pipelineStages } from "@rl-one/domain/literals";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { describeError, entityName } from "@/lib/errors";

interface Look {
  readonly label: string;
  readonly tone: Tone;
}
interface Hinted extends Look {
  readonly hint: string;
}

/** The choices of a filter, as they read on screen. */
const optionsOf = <K extends string>(
  values: ReadonlyArray<K>,
  meta: Readonly<Record<K, Look>>,
): ReadonlyArray<FacetOption> => values.map((value) => ({ value, label: meta[value].label }));

const badge = ({ tone, label }: Look) => <StatusBadge tone={tone}>{label}</StatusBadge>;

/** How each credit status reads on screen. */
export const creditStatusMeta: Record<CreditStatus, Hinted> = {
  clear: { label: "Clear", tone: "success", hint: "Trading normally" },
  refer: { label: "Refer", tone: "warning", hint: "Check with accounts before accepting orders" },
  limit_exceeded: {
    label: "Over limit",
    tone: "serious",
    hint: "Balance is over the credit limit",
  },
  pro_forma: { label: "Pro forma", tone: "info", hint: "Pays before goods are shipped" },
  new_or_closed: { label: "New / closed", tone: "neutral", hint: "No credit account open" },
  on_stop: { label: "On stop", tone: "critical", hint: "Orders and shipping are refused" },
};

/** "its first 2 orders", or "every order". */
const prepaidOrders = (n: number | null) =>
  n === null ? "every order" : n === 1 ? "its first order" : `its first ${n} orders`;

/** What an account's credit status means for it: which orders a pro forma account pays for first. */
export const creditStatusHint = (
  customer: Pick<Customer, "creditStatus" | "prepayOrders" | "prepaysNextOrder">,
) =>
  customer.creditStatus !== "pro_forma"
    ? creditStatusMeta[customer.creditStatus].hint
    : `Pays for ${prepaidOrders(customer.prepayOrders)} before shipping: ${
        customer.prepaysNextOrder
          ? "the next order can't ship until its payment is recorded"
          : "it has placed them, so new orders ship on account"
      }`;

export const creditStatuses = Object.keys(creditStatusMeta) as ReadonlyArray<CreditStatus>;

/** The problems a customer's tax code can have (`CustomerSummary.taxProblem`), as a filter. */
export const taxProblemOptions: ReadonlyArray<{
  readonly value: TaxProblem;
  readonly label: string;
}> = [
  { value: "wrong_tax", label: "Not its province's" },
  { value: "no_rate", label: "Has no rate" },
  { value: "no_code", label: "No tax code" },
  { value: "no_place_code", label: "Province not in Setup" },
  { value: "no_pst", label: "PST left off" },
  { value: "retired", label: "Code is retired" },
];

export const creditStatusOptions = optionsOf(creditStatuses, creditStatusMeta);

export const accountTypeMeta: Record<CustomerAccountType, Look> = {
  customer: { label: "Customer", tone: "neutral" },
  prospect: { label: "Prospect", tone: "info" },
};

export const accountTypeOptions = optionsOf(["customer", "prospect"], accountTypeMeta);

/** How each pipeline stage reads on screen, in pipeline order. */
export const pipelineStageMeta: Record<PipelineStage, Hinted> = {
  lead: { label: "Lead", tone: "neutral", hint: "Worth contacting; not yet talking about work" },
  qualified: { label: "Qualified", tone: "info", hint: "Has work RL could make" },
  quoted: { label: "Quoted", tone: "info", hint: "Sent a quote; waiting on an answer" },
  follow_up: { label: "Follow up", tone: "warning", hint: "Due a call or visit" },
  not_a_fit: { label: "Not a fit", tone: "neutral", hint: "Nothing RL can make for them" },
  lost: { label: "Lost", tone: "serious", hint: "Went elsewhere" },
};

export const pipelineStageOptions = optionsOf(pipelineStages, pipelineStageMeta);

export const PipelineStageBadge = ({ stage }: { readonly stage: PipelineStage }) =>
  badge(pipelineStageMeta[stage]);

export const CreditStatusBadge = ({ status }: { readonly status: CreditStatus }) =>
  badge(creditStatusMeta[status]);

export const AccountTypeBadge = ({ type }: { readonly type: CustomerAccountType }) =>
  badge(accountTypeMeta[type]);

/**
 * Marks a cash account wherever staff take or handle its orders. What a cash account
 * changes (pay before despatch?) is still open (go-live questionnaire A14).
 */
export const CashAccountBadge = () => badge({ tone: "warning", label: "Cash account" });

/** Marks the house account: it holds RL's own generic items, which any customer orders. */
export const HouseAccountBadge = () => badge({ tone: "info", label: "House account" });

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
  areaCode: "area",
  classificationCode: "classification",
  marketCode: "market",
  sectorCode: "sector",
  enquirySourceCode: "enquiry source",
  lapsedReasonCode: "lapsed reason",
  deliveryCode: "delivery",
  zoneCode: "zone",
  taxCode: "tax",
  currencyCode: "currency",
  taskTypeCode: "task type",
  "followUp.taskTypeCode": "task type",
  outcomeCode: "outcome",
};

/** A sentence for the tagged errors the customer RPCs return. */
export const describeCustomerError = (error: unknown): string =>
  describeError(error, {
    CustomerCodeTaken: () => "That account code is already taken",
    AlreadyExists: () => "That account code is already taken",
    ItemPrefixTaken: (e) =>
      `${e.itemPrefix} is already on ${e.customerCode}'s item numbers: pick other letters`,
    CustomerNotFound: () => "This account no longer exists",
    ProspectChecksMissing: (e) =>
      `Not recorded yet: ${e.missing
        .map((check) => onboardingCheckLabels[check].toLowerCase())
        .join(" and ")}`,
    UnknownReference: (e) =>
      `“${e.value}” isn't a ${fieldLabels[e.field] ?? e.field} code that's set up`,
    NotFound: (e) => `That ${entityName(e.entity)} no longer exists`,
  });

/** A refused save in those words, for `useSave`. */
export const sayCustomerError = (exit: Exit.Exit<unknown, unknown>) =>
  describeCustomerError(failureOf(exit));
