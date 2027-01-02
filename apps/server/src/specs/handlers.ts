import {
  CurrentUser,
  type DeliverToPricing,
  SamplePackingSlip,
  type SpecDetail,
  SpecRpcs,
  SpecSizeMatch,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { StaffAskRepo } from "../asks/StaffAskRepo.ts";
import { RouteOps } from "../estimating/RouteOps.ts";
import { askAboutItem } from "../shared/AskFirst.ts";
import { eachShownBy, shownBy } from "../shared/Contacts.ts";
import { offsetPage, onRows } from "../shared/Paging.ts";
import { needs } from "../shared/refusals.ts";
import { CustomerPriceRepo } from "./CustomerPriceRepo.ts";
import { redactSample, redactSpec, redactSpecSummary } from "./redact.ts";
import { SampleJobs } from "./SampleJobs.ts";
import { SpecCostingRepo } from "./SpecCostingRepo.ts";
import { SpecDocumentRepo } from "./SpecDocumentRepo.ts";
import { SpecRepo } from "./SpecRepo.ts";

const visiblePricing = shownBy((user, pricing: DeliverToPricing) =>
  user.can("costs.view")
    ? pricing
    : {
        ...pricing,
        bands: pricing.bands.map((b) => ({ ...b, costEach: null, approvedCostEach: null })),
      },
);
const visible = shownBy<SpecDetail>(redactSpec);
const visibleSummaries = eachShownBy(redactSpecSummary);
const visibleMatches = eachShownBy(
  (user, m: SpecSizeMatch) => new SpecSizeMatch({ ...m, spec: redactSpecSummary(user, m.spec) }),
);
const visibleSamples = eachShownBy(redactSample);

export const SpecsLive = Layer.mergeAll(
  SpecRepo.layer,
  CustomerPriceRepo.layer,
  SpecDocumentRepo.layer,
).pipe(Layer.provide(RouteOps.layer), (specs) => Layer.provideMerge(SpecCostingRepo.live, specs));

export const SpecHandlers = SpecRpcs.toLayer(
  Effect.gen(function* () {
    const specs = yield* SpecRepo;
    const prices = yield* CustomerPriceRepo;
    const costing = yield* SpecCostingRepo;
    const documents = yield* SpecDocumentRepo;
    const samples = yield* SampleJobs;
    const asks = yield* StaffAskRepo;
    const ask = askAboutItem(yield* SqlClient.SqlClient);
    return {
      listSpecs: (query) => visibleSummaries(specs.list(query)),
      pageSpecs: (query) => onRows(specs.page(query), visibleSummaries),
      searchSpecsBySize: (query) => visibleMatches(specs.searchBySize(query)),
      pageSpecsBySize: (query) => onRows(offsetPage(specs.searchBySize, query), visibleMatches),
      getSpec: (ref) => visible(specs.get(ref)),
      createSpec: (input) => visible(costing.fillNew(input).pipe(Effect.flatMap(specs.create))),
      updateSpecVersion: (input) =>
        Effect.gen(function* () {
          const inPlace = (yield* CurrentUser).can("prices.edit");
          return yield* ask(specs.getWithoutHistory(input), specs.update(input, inPlace));
        }).pipe(visible),
      raiseSpecVersion: (input) =>
        visible(
          input.design === undefined
            ? specs.raiseVersion(input)
            : ask(specs.getWithoutHistory({ specNo: input.specNo }), specs.raiseVersion(input)),
        ),
      markSpecChecked: ({ part, ...ref }) => visible(specs.markChecked(ref, part)),
      cloneSpec: (input) => visible(specs.clone(input)),
      /**
       * A caller without `costs.view` never saw the break costs, and one without `prices.view` the
       * minimum order values: a break they send without one keeps the current break's of that
       * quantity.
       */
      setSpecQtyBreaks: ({ breaks, ...ref }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const keepCosts = !user.can("costs.view");
          const keepMinimums = !user.can("prices.view");
          const inPlace = user.can("prices.edit");
          if (!keepCosts && !keepMinimums) return yield* specs.setQtyBreaks(ref, breaks, inPlace);
          const current = new Map((yield* specs.get(ref)).qtyBreaks.map((b) => [b.quantity, b]));
          return yield* specs.setQtyBreaks(
            ref,
            breaks.map((b) => {
              const was = current.get(b.quantity);
              if (was === undefined) return b;
              const keptCost = b.totalCostPer1000 === undefined ? was.totalCostPer1000 : null;
              return {
                ...b,
                ...(keepCosts && keptCost != null && { totalCostPer1000: keptCost }),
                ...(keepMinimums &&
                  b.minOrderValue === undefined && { minOrderValue: was.minOrderValue }),
              };
            }),
            inPlace,
          );
        }).pipe(visible),
      setSpecMinOrderValues: ({ minimums, ...ref }) =>
        visible(specs.setMinOrderValues(ref, minimums)),
      setSpecPalletPrice: ({ palletPrice, ...ref }) =>
        visible(specs.setPalletPrice(ref, palletPrice)),
      setSpecRoute: ({ route, ...ref }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* specs.setRoute(ref, route, {
            inPlace: user.can("prices.edit"),
            anyTime: user.can("production.edit"),
          });
        }).pipe(visible),
      setSpecCharges: ({ charges, ...ref }) =>
        Effect.gen(function* () {
          const inPlace = (yield* CurrentUser).can("prices.edit");
          return yield* specs.setCharges(ref, charges, inPlace);
        }).pipe(visible),
      /**
       * As approving a quote does (OrderlineBOX limits it to the users of Spec Pricing Access,
       * PCKs026).
       */
      setSpecStatus: (input) =>
        Effect.gen(function* () {
          if (input.status === "approved") yield* needs("quotes.approve");
          const set = visible(specs.setStatus(input));
          return yield* input.status === "approved" ? asks.approving(input.specNo, set) : set;
        }),
      markSpecAiReviewed: ({ specNo }) => visible(specs.markAiReviewed(specNo)),
      setSpecPotentialValue: ({ specNo, potentialValue }) =>
        visible(specs.setPotentialValue(specNo, potentialValue)),
      setSpecCustoms: (input) => visible(specs.setCustoms(input)),
      setSpecOrdering: ({ specNo, ordering }) => visible(specs.setOrdering(specNo, ordering)),
      moveSpec: (input) => visible(specs.move(input)),
      renumberSpec: (input) => visible(specs.renumber(input)),
      moveSpecVersionStock: (input) => visible(specs.moveStock(input)),
      archiveSpec: ({ specNo, archived }) => visible(specs.archive(specNo, archived)),
      previewSpecArchive: (cutOff) => specs.previewArchive(cutOff),
      archiveOldSpecs: (input) => specs.archiveOld(input),
      listSpecEvents: ({ specNo }) => specs.listEvents(specNo),
      setToolLocation: (input) => specs.setToolLocation(input),
      listSpecSamples: (query) => visibleSamples(specs.listSamples(query)),
      pageSpecSamples: (query) => onRows(offsetPage(specs.listSamples, query), visibleSamples),
      listSpecDocuments: ({ specNo }) => documents.list(specNo),
      addSpecDocument: (input) => documents.add(input),
      updateSpecDocument: (input) => documents.update(input),
      removeSpecDocument: ({ id }) => documents.remove(id),
      createSpecSample: (input) => specs.createSample(input),
      updateSpecSample: (input) => samples.update(input),
      makeSpecSample: ({ id }) => samples.make(id),
      replySpecSample: (input) => specs.replySample(input),
      sendSpecSample: (input) => shownBy(redactSample)(specs.sendSample(input)),
      getSamplePackingSlip: ({ id }) =>
        shownBy(
          (user, slip: SamplePackingSlip) =>
            new SamplePackingSlip({ ...slip, sample: redactSample(user, slip.sample) }),
        )(specs.samplePackingSlip(id)),
      listCustomerPrices: (query) => prices.list(query),
      pageCustomerPrices: (query) => offsetPage(prices.list, query),
      setCustomerPriceBands: (input) => prices.setBands(input),
      listCustomerPriceHistory: (query) => prices.history(query),
      pageCustomerPriceHistory: (query) => offsetPage(prices.history, query),
      getDeliverToPricing: ({ customerPriceId }) =>
        visiblePricing(prices.deliverToPricing(customerPriceId)),
      approveDeliverToPrices: (input) => visiblePricing(prices.approveDeliverTo(input)),
    };
  }),
).pipe(
  Layer.provide(SampleJobs.layer),
  Layer.provide(SpecsLive),
  Layer.provide(StaffAskRepo.layer),
);
