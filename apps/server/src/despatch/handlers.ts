import {
  CurrentUser,
  type DeliveryProblem,
  type DespatchableLine,
  type DespatchDetail,
  type DespatchHistoryLine,
  type DespatchInvoicePreview,
  DespatchRpcs,
  type DespatchSummary,
  type DraftDespatch,
  ShippingCustomer,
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
  shownBy,
  withoutContacts,
} from "../shared/Contacts.ts";
import { forViewer } from "../shared/followFilters.ts";
import { offsetPage, onRows } from "../shared/Paging.ts";
import { invalid, needs } from "../shared/refusals.ts";
import { DeliveryFollowUps } from "../transport/DeliveryFollowUps.ts";
import { DeliveryRequirements } from "./DeliveryRequirements.ts";
import { DespatchHistory } from "./DespatchHistory.ts";
import { DespatchService } from "./DespatchService.ts";
import { DraftDespatches } from "./DraftDespatches.ts";
import { ProofEmails } from "./ProofEmails.ts";
import { ProofOfDeliveryStore } from "./ProofOfDeliveryStore.ts";

/**
 * Without `contacts.view` (the shop floor), where goods go by name only, which is all a pallet label
 * needs: no street, phone or contact, nor any in what staff wrote.
 */
const shipToByName = (to: DespatchDetail | DraftDespatch) => ({
  deliveryAddress: to.deliveryAddress && {
    ...to.deliveryAddress,
    addressLines: [],
    city: "",
    region: "",
    postcode: "",
    country: "",
    phone: "",
    contactName: "",
  },
  invoiceAddress: nameOnly(to.invoiceAddress),
  deliveryInstructions: withoutContacts(to.deliveryInstructions),
  orderInstructions: instructionsWithoutContacts(to.orderInstructions),
  driverNote: withoutContacts(to.driverNote),
  appointment: appointmentWithoutContacts(to.appointment),
});

const problemWithoutContacts = (problem: DeliveryProblem | null): DeliveryProblem | null =>
  problem && {
    ...problem,
    note: withoutContacts(problem.note),
    resolution: problem.resolution && {
      ...problem.resolution,
      note: withoutContacts(problem.resolution.note),
    },
  };

const visible = shownBy<DespatchDetail>((user, d) => ({
  ...d,
  ...(!user.can("prices.view") && {
    invoiceTotal: null,
    freight: d.freight && { ...d.freight, amount: null },
    customs: d.customs && {
      ...d.customs,
      total: null,
      lines: d.customs.lines.map((l) => ({ ...l, unitValue: null, value: null })),
    },
  }),
  ...(!seesContacts(user) && {
    ...shipToByName(d),
    freightBillTo: withoutContacts(d.freightBillTo),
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
  }),
}));

const visibleDraft = shownBy<DraftDespatch>((user, draft) => {
  if (seesContacts(user)) return draft;
  const { freightBillTo } = draft.carrierDetails;
  const { callAheadNote } = draft.deliveryTerms;
  return {
    ...draft,
    ...shipToByName(draft),
    carrierDetails: {
      ...draft.carrierDetails,
      ...(freightBillTo !== undefined && { freightBillTo: withoutContacts(freightBillTo) }),
    },
    deliveryTerms: {
      ...draft.deliveryTerms,
      ...(callAheadNote !== undefined && { callAheadNote: withoutContacts(callAheadNote) }),
    },
  };
});

const visibleLines = shownBy<ReadonlyArray<DespatchableLine>>((user, lines) =>
  lines.map((l) => ({
    ...l,
    ...(!user.can("prices.view") && { outstandingValue: null }),
    ...(!seesContacts(user) && {
      creditStatus: null,
      stopOverriddenBy: null,
      deliveryAddressCity: l.deliveryAddressCity === null ? null : "",
      city: "",
      postcode: "",
      specialInstructions: withoutContacts(l.specialInstructions),
      marks: { ...l.marks, appointment: appointmentWithoutContacts(l.marks.appointment) },
    }),
  })),
);

const visibleHistory = shownBy<ReadonlyArray<DespatchHistoryLine>>((user, lines) =>
  user.can("prices.view") ? lines : lines.map((l) => ({ ...l, value: null })),
);

const visibleAll = shownBy<ReadonlyArray<DespatchSummary>>((user, despatches) =>
  despatches.map((d) => ({
    ...d,
    ...(!user.can("prices.view") && { invoiceTotal: null }),
    ...(!seesContacts(user) && {
      callAheadNote: withoutContacts(d.callAheadNote),
      deliveryProblem: problemWithoutContacts(d.deliveryProblem),
    }),
  })),
);

const visiblePreview = shownBy<DespatchInvoicePreview>((user, preview) =>
  user.can("prices.view") ? preview : { ...preview, goodsTotal: null, palletTotal: 0 },
);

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
    /** One just written to. */
    const found = (despatchNo: number) => despatches.get(despatchNo).pipe(Effect.orDie);
    return {
      listDespatchableLines: (input) => visibleLines(forViewer(input, despatches.listDespatchable)),
      pageDespatchableLines: (input) =>
        onRows(
          forViewer(input, (mine) => offsetPage(despatches.listDespatchable, mine)),
          visibleLines,
        ),
      createDespatch: (input) => visible(despatches.create(input)),
      previewDespatchInvoice: (input) => visiblePreview(despatches.previewInvoice(input)),
      getShippingCustomer: ({ customerCode }) =>
        Effect.gen(function* () {
          const customer = yield* customers.get(customerCode);
          const deliveryAddresses = yield* addresses.list({ customerCode });
          return new ShippingCustomer({ ...customer, deliveryAddresses });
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
      emailProofOfDelivery: ({ despatchNo }) =>
        Effect.gen(function* () {
          const emailId = yield* proofEmails.sendNow(despatchNo);
          const despatch = yield* visible(despatches.get(despatchNo));
          const email = despatch.proofEmailing.emails.find((e) => e.id === emailId);
          if (email === undefined) return yield* Effect.die(`Email ${emailId} was not kept`);
          return { despatch, email };
        }),
      // A signed scan can't be blanked of the address and signature it shows.
      getProofOfDelivery: ({ despatchNo, forCustomer }) =>
        Effect.andThen(needs("contacts.view"), () => proofs.get(despatchNo, forCustomer)),
      getPastReceipt: ({ despatchNo, pastDeliveryId }) =>
        Effect.andThen(needs("contacts.view"), () =>
          proofs.pastReceipt(despatchNo, pastDeliveryId),
        ),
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
