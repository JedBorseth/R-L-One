import {
  CurrentUser,
  type DeliveryProblem,
  type DespatchableLine,
  type DespatchDetail,
  type DespatchHistoryLine,
  DespatchRpcs,
  type DespatchSummary,
  type DraftDespatch,
  Forbidden,
  ShippingCustomer,
  type StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CustomerRepo } from "../customers/CustomerRepo.ts";
import { DeliveryAddressRepo } from "../customers/DeliveryAddressRepo.ts";
import { FreightService } from "../freight/FreightService.ts";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { JobFactory } from "../production/JobFactory.ts";
import { KitJobs } from "../production/KitJobs.ts";
import { OpenOrderIncreases } from "../sales/OpenOrderIncreases.ts";
import { OrderLineAmendments } from "../sales/OrderLineAmendments.ts";
import { OrderPriceCuts } from "../sales/OrderPriceCuts.ts";
import { OrderPricing } from "../sales/OrderPricing.ts";
import {
  appointmentWithoutContacts,
  deliveryWithoutContacts,
  instructionsWithoutContacts,
  nameOnly,
  seesContacts,
  withoutContacts,
} from "../shared/Contacts.ts";
import { forViewer } from "../shared/followFilters.ts";
import { offsetPage, onRows } from "../shared/Paging.ts";
import { invalid } from "../shared/refusals.ts";
import { DeliveryFollowUps } from "../transport/DeliveryFollowUps.ts";
import { DeliveryRequirements } from "./DeliveryRequirements.ts";
import { DespatchHistory } from "./DespatchHistory.ts";
import { DespatchService } from "./DespatchService.ts";
import { DraftDespatches } from "./DraftDespatches.ts";
import { ProofEmails } from "./ProofEmails.ts";
import { ProofOfDeliveryStore } from "./ProofOfDeliveryStore.ts";

/**
 * Despatch notes carry no prices; only the total of the invoice each one raised is a selling
 * value, blanked for staff without `prices.view`.
 */
const visible = <E, R>(effect: Effect.Effect<DespatchDetail, E, R>) =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    const despatch = withoutContactDetails(user, yield* effect);
    return user.can("prices.view")
      ? despatch
      : {
          ...despatch,
          invoiceTotal: null,
          freight: despatch.freight && { ...despatch.freight, amount: null },
          customs: despatch.customs && {
            ...despatch.customs,
            total: null,
            lines: despatch.customs.lines.map((l) => ({ ...l, unitValue: null, value: null })),
          },
        };
  });

/**
 * Staff without `contacts.view` (the shop floor) see where the goods went by name only: no
 * street, city, post code, phone or contact, no phone numbers or emails in the delivery instructions
 * or the call-ahead note, and not where the driver signed. The pallet label needs only the
 * delivery address's name.
 */
const withoutContactDetails = (user: StaffUser, d: DespatchDetail): DespatchDetail =>
  seesContacts(user)
    ? d
    : {
        ...d,
        deliveryAddress: d.deliveryAddress && {
          ...d.deliveryAddress,
          addressLines: [],
          city: "",
          region: "",
          postcode: "",
          country: "",
          phone: "",
          contactName: "",
        },
        invoiceAddress: nameOnly(d.invoiceAddress),
        deliveryInstructions: withoutContacts(d.deliveryInstructions),
        orderInstructions: instructionsWithoutContacts(d.orderInstructions),
        freightBillTo: withoutContacts(d.freightBillTo),
        driverNote: withoutContacts(d.driverNote),
        appointment: appointmentWithoutContacts(d.appointment),
        callAheadNote: withoutContacts(d.callAheadNote),
        deliveryProblem: problemWithoutContacts(d.deliveryProblem),
        delivery: d.delivery && deliveryWithoutContacts(d.delivery),
        pastDeliveries: d.pastDeliveries.map((p) => ({
          ...deliveryWithoutContacts(p),
          replacedReason: withoutContacts(p.replacedReason),
        })),
        proofEmailing: {
          ...d.proofEmailing,
          recipient: d.proofEmailing.recipient === null ? null : "",
          emails: d.proofEmailing.emails.map((e) => ({
            ...e,
            recipients: [],
            withheld: [],
            detail: withoutContacts(e.detail),
          })),
        },
      };

const problemWithoutContacts = (problem: DeliveryProblem | null): DeliveryProblem | null =>
  problem && {
    ...problem,
    note: withoutContacts(problem.note),
    resolution: problem.resolution && {
      ...problem.resolution,
      note: withoutContacts(problem.resolution.note),
    },
  };

/** As a despatch note, a draft shows staff without `contacts.view` its addresses by name only. */
const visibleDraft = <E, R>(effect: Effect.Effect<DraftDespatch, E, R>) =>
  Effect.gen(function* () {
    const draft = yield* effect;
    const user = yield* CurrentUser;
    if (seesContacts(user)) return draft;
    return {
      ...draft,
      deliveryAddress: draft.deliveryAddress && {
        ...draft.deliveryAddress,
        addressLines: [],
        city: "",
        region: "",
        postcode: "",
        country: "",
        phone: "",
        contactName: "",
      },
      invoiceAddress: nameOnly(draft.invoiceAddress),
      deliveryInstructions: withoutContacts(draft.deliveryInstructions),
      driverNote: withoutContacts(draft.driverNote),
      appointment: appointmentWithoutContacts(draft.appointment),
      orderInstructions: instructionsWithoutContacts(draft.orderInstructions),
      carrierDetails: {
        ...draft.carrierDetails,
        ...(draft.carrierDetails.freightBillTo === undefined
          ? {}
          : { freightBillTo: withoutContacts(draft.carrierDetails.freightBillTo) }),
      },
      deliveryTerms: {
        ...draft.deliveryTerms,
        ...(draft.deliveryTerms.callAheadNote === undefined
          ? {}
          : { callAheadNote: withoutContacts(draft.deliveryTerms.callAheadNote) }),
      },
    };
  });

/**
 * Without `contacts.view`, a line names its delivery address but not the city, post code or
 * credit; without `prices.view`, no value.
 */
const visibleLines = <E, R>(effect: Effect.Effect<ReadonlyArray<DespatchableLine>, E, R>) =>
  Effect.gen(function* () {
    const lines = yield* effect;
    const user = yield* CurrentUser;
    const contacts = seesContacts(user);
    const prices = user.can("prices.view");
    if (contacts && prices) return lines;
    return lines.map((l) => ({
      ...l,
      ...(prices ? {} : { outstandingValue: null }),
      ...(contacts
        ? {}
        : {
            creditStatus: null,
            stopOverriddenBy: null,
            deliveryAddressCity: l.deliveryAddressCity === null ? null : "",
            city: "",
            postcode: "",
            specialInstructions: withoutContacts(l.specialInstructions),
            marks: {
              ...l.marks,
              appointment: appointmentWithoutContacts(l.marks.appointment),
            },
          }),
    }));
  });

/** Without `prices.view`, the history gives no values. */
const visibleHistory = <E, R>(effect: Effect.Effect<ReadonlyArray<DespatchHistoryLine>, E, R>) =>
  Effect.gen(function* () {
    const lines = yield* effect;
    if ((yield* CurrentUser).can("prices.view")) return lines;
    return lines.map((l) => ({ ...l, value: null }));
  });

/** Without `prices.view` no invoice total; without `contacts.view` no number in the call-ahead note. */
const visibleAll = <E, R>(effect: Effect.Effect<ReadonlyArray<DespatchSummary>, E, R>) =>
  Effect.gen(function* () {
    const despatches = yield* effect;
    const user = yield* CurrentUser;
    const prices = user.can("prices.view");
    const contacts = seesContacts(user);
    if (prices && contacts) return despatches;
    return despatches.map((d) => ({
      ...d,
      ...(prices ? {} : { invoiceTotal: null }),
      ...(contacts
        ? {}
        : {
            callAheadNote: withoutContacts(d.callAheadNote),
            deliveryProblem: problemWithoutContacts(d.deliveryProblem),
          }),
    }));
  });

export const DespatchHandlers = DespatchRpcs.toLayer(
  Effect.gen(function* () {
    const despatches = yield* DespatchService;
    const proofs = yield* ProofOfDeliveryStore;
    const history = yield* DespatchHistory;
    const requirements = yield* DeliveryRequirements;
    const drafts = yield* DraftDespatches;
    const proofEmails = yield* ProofEmails;
    const followUps = yield* DeliveryFollowUps;
    const customers = yield* CustomerRepo;
    const addresses = yield* DeliveryAddressRepo;
    /** A BOL just written to, so there. */
    const found = (despatchNo: number) => despatches.get(despatchNo).pipe(Effect.orDie);
    return {
      listDespatchableLines: (input) => visibleLines(forViewer(input, despatches.listDespatchable)),
      pageDespatchableLines: (input) =>
        onRows(
          forViewer(input, (mine) => offsetPage(despatches.listDespatchable, mine)),
          visibleLines,
        ),
      createDespatch: (input) => visible(despatches.create(input)),
      previewDespatchInvoice: (input) =>
        Effect.gen(function* () {
          const preview = yield* despatches.previewInvoice(input);
          return (yield* CurrentUser).can("prices.view")
            ? preview
            : { ...preview, goodsTotal: null, palletTotal: 0 };
        }),
      getShippingCustomer: ({ customerCode }) =>
        Effect.gen(function* () {
          const customer = yield* customers.get(customerCode);
          const deliveryAddresses = yield* addresses.list({ customerCode });
          return new ShippingCustomer({
            code: customer.code,
            name: customer.name,
            creditStatus: customer.creditStatus,
            poRequired: customer.poRequired,
            deliveryInstructions: customer.deliveryInstructions,
            deliveryMethod: customer.deliveryMethod,
            deliveryWindow: customer.deliveryWindow,
            freightTerms: customer.freightTerms,
            callAhead: customer.callAhead,
            callAheadNote: customer.callAheadNote,
            carrierName: customer.carrierName,
            freightBillTo: customer.freightBillTo,
            freightClass: customer.freightClass,
            notifyBeforeShipping: customer.notifyBeforeShipping,
            invoiceBeforeShipping: customer.invoiceBeforeShipping,
            driverNote: customer.driverNote,
            deliveryAddresses,
          });
        }),
      cancelDespatch: ({ despatchNo, reason }) => visible(despatches.cancel(despatchNo, reason)),
      listDespatches: (input) => visibleAll(despatches.list(input)),
      pageDespatches: (input) => onRows(despatches.page(input), visibleAll),
      getDespatch: ({ despatchNo }) => visible(despatches.get(despatchNo)),
      setDespatchBlind: ({ despatchNo, blind }) => visible(despatches.setBlind(despatchNo, blind)),
      correctDespatch: (input) => visible(despatches.correct(input)),
      setDespatchDelivery: (input) => visible(despatches.setDelivery(input)),
      setDespatchFreight: ({ despatchNo, freight, opened, freightReason }) =>
        visible(despatches.setFreight(despatchNo, freight, opened, freightReason)),
      resolveDeliveryProblem: ({ despatchNo, note }) =>
        visible(followUps.resolve(despatchNo, note).pipe(Effect.andThen(found(despatchNo)))),
      setReadyForPickup: ({ despatchNo, ready }) =>
        visible(followUps.setReady(despatchNo, ready).pipe(Effect.andThen(found(despatchNo)))),
      uploadProofOfDelivery: (input) => proofs.upload(input),
      setProofOnFile: ({ despatchNos, onFile }) => proofs.setOnFile(despatchNos, onFile),
      setProofForCustomer: ({ despatchNo, customerMaySee }) =>
        proofs.setForCustomer(despatchNo, customerMaySee),
      /** The despatch with the record of the email just sent or tried (docs/email.md). */
      emailProofOfDelivery: ({ despatchNo }) =>
        Effect.gen(function* () {
          const emailId = yield* proofEmails.sendNow(despatchNo);
          const despatch = yield* visible(despatches.get(despatchNo));
          const email = despatch.proofEmailing.emails.find((e) => e.id === emailId);
          if (email === undefined) return yield* Effect.die(`Email ${emailId} was not kept`);
          return { despatch, email };
        }),
      /**
       * The signed scan shows the consignee's address and signature, which a file can't be
       * blanked of, so it also needs `contacts.view`.
       */
      getProofOfDelivery: ({ despatchNo, forCustomer }) =>
        Effect.gen(function* () {
          if (!seesContacts(yield* CurrentUser)) {
            return yield* new Forbidden({ permission: "contacts.view" });
          }
          return yield* proofs.get(despatchNo, forCustomer);
        }),
      getPastReceipt: ({ despatchNo, pastDeliveryId }) =>
        Effect.gen(function* () {
          if (!seesContacts(yield* CurrentUser)) {
            return yield* new Forbidden({ permission: "contacts.view" });
          }
          return yield* proofs.pastReceipt(despatchNo, pastDeliveryId);
        }),
      listDespatchHistory: (input) => visibleHistory(history.list(input)),
      despatchTimingCounts: (input) => history.timing(input),
      pageDespatchHistory: (input) => onRows(offsetPage(history.list, input), visibleHistory),
      rescheduleDeliveries: (input) =>
        Effect.gen(function* () {
          // Production may move a promised date, as whoever ships may, but only saying why.
          if (input.reason === undefined && !(yield* CurrentUser).can("orders.edit")) {
            return yield* invalid("say why the date moves");
          }
          return { moved: yield* requirements.reschedule(input) };
        }),
      listOrderNotes: ({ orderNo }) => requirements.listNotes(orderNo),
      addOrderNote: ({ orderNo, note }) => requirements.addNote(orderNo, note),
      listLinePallets: ({ salesOrderLineIds, draftNo }) =>
        despatches.linePallets(salesOrderLineIds, draftNo),
      createDraftDespatch: (input) => visibleDraft(drafts.create(input)),
      listDraftDespatches: (input) => drafts.list(input),
      pageDraftDespatches: (input) => offsetPage(drafts.list, input),
      getDraftDespatch: ({ draftNo }) => visibleDraft(drafts.get(draftNo)),
      confirmDraftDespatch: (input) => visible(drafts.confirm(input)),
      cancelDraftDespatch: ({ draftNo, reason }) => visibleDraft(drafts.cancel(draftNo, reason)),
      markDraftDespatchPrinted: ({ draftNo }) => drafts.markPrinted(draftNo),
    };
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      DraftDespatches.layer.pipe(
        Layer.provideMerge(
          DespatchService.layer.pipe(
            Layer.provide(FreightService.layer),
            Layer.provide(InvoiceStore.layer),
            Layer.provide(OpenOrderIncreases.layer),
          ),
        ),
      ),
      DeliveryAddressRepo.layer.pipe(Layer.provideMerge(CustomerRepo.layer)),
      ProofOfDeliveryStore.layer,
      ProofEmails.layer,
      DeliveryFollowUps.layer,
      DespatchHistory.layer,
      DeliveryRequirements.layer.pipe(
        Layer.provide(OrderLineAmendments.layer),
        Layer.provide(OrderPriceCuts.layer),
        Layer.provide(OrderPricing.layer),
        Layer.provide(KitJobs.layer),
        Layer.provide(JobFactory.layer),
      ),
    ),
  ),
);
