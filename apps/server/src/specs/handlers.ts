import {
  CurrentUser,
  type DeliverToPricing,
  Forbidden,
  SamplePackingSlip,
  type SpecDetail,
  SpecRpcs,
  type SpecSample,
  SpecSizeMatch,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { StaffAskRepo } from "../asks/StaffAskRepo.ts";
import { RouteOps } from "../estimating/RouteOps.ts";
import { askAboutItem } from "../shared/AskFirst.ts";
import { offsetPage, onRows } from "../shared/Paging.ts";
import { CustomerPriceRepo } from "./CustomerPriceRepo.ts";
import { redactSample, redactSpec, redactSpecSummary } from "./redact.ts";
import { SampleJobs } from "./SampleJobs.ts";
import { SpecCostingRepo } from "./SpecCostingRepo.ts";
import { SpecDocumentRepo } from "./SpecDocumentRepo.ts";
import { SpecRepo } from "./SpecRepo.ts";

/** Deliver-to pricing without its costs, for staff without `costs.view`. */
const blankPricingCosts = (pricing: DeliverToPricing) =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    return user.can("costs.view")
      ? pricing
      : {
          ...pricing,
          bands: pricing.bands.map((b) => ({ ...b, costEach: null, approvedCostEach: null })),
        };
  });

/** Specs and customer prices. Requires `SqlClient`, `References` and `Sequences`. */
export const SpecsLive = Layer.mergeAll(
  SpecRepo.layer,
  CustomerPriceRepo.layer,
  SpecDocumentRepo.layer,
).pipe(
  Layer.provide(RouteOps.layer),
  // What a new spec takes from its style, and costing on the quote engine.
  (specs) => Layer.provideMerge(SpecCostingRepo.live, specs),
);

const visibleMatches = <E, R>(matches: Effect.Effect<ReadonlyArray<SpecSizeMatch>, E, R>) =>
  Effect.gen(function* () {
    const rows = yield* matches;
    const user = yield* CurrentUser;
    return rows.map((m) => new SpecSizeMatch({ ...m, spec: redactSpecSummary(user, m.spec) }));
  });

const visibleSamples = <E, R>(samples: Effect.Effect<ReadonlyArray<SpecSample>, E, R>) =>
  Effect.gen(function* () {
    const rows = yield* samples;
    const user = yield* CurrentUser;
    return rows.map((row) => redactSample(user, row));
  });

export const SpecHandlers = SpecRpcs.toLayer(
  Effect.gen(function* () {
    const specs = yield* SpecRepo;
    const prices = yield* CustomerPriceRepo;
    const costing = yield* SpecCostingRepo;
    const documents = yield* SpecDocumentRepo;
    const samples = yield* SampleJobs;
    const asks = yield* StaffAskRepo;
    const ask = askAboutItem(yield* SqlClient.SqlClient);
    /** Blanks the prices and costs the caller may not see. */
    const visible = <E, R>(spec: Effect.Effect<SpecDetail, E, R>) =>
      Effect.gen(function* () {
        const detail = yield* spec;
        return redactSpec(yield* CurrentUser, detail);
      });
    return {
      listSpecs: (query) =>
        Effect.gen(function* () {
          const rows = yield* specs.list(query);
          const user = yield* CurrentUser;
          return rows.map((row) => redactSpecSummary(user, row));
        }),
      pageSpecs: (query) =>
        Effect.gen(function* () {
          const page = yield* specs.page(query);
          const user = yield* CurrentUser;
          return { ...page, rows: page.rows.map((row) => redactSpecSummary(user, row)) };
        }),
      searchSpecsBySize: (query) => visibleMatches(specs.searchBySize(query)),
      pageSpecsBySize: (query) => onRows(offsetPage(specs.searchBySize, query), visibleMatches),
      getSpec: (ref) => visible(specs.get(ref)),
      // A spec made from a style takes its glue flap, blank, scores and route from it.
      createSpec: (input) => visible(costing.fillNew(input).pipe(Effect.flatMap(specs.create))),
      // An approved or ordered version changes in place only for staff with `prices.edit`.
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
       * A caller without `costs.view` never saw the break costs, and one without
       * `prices.view` never saw the minimum order values, so a break they send without one
       * keeps the value of the current break of the same quantity. An approved or ordered
       * version's prices change only for staff with `prices.edit`.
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
              let kept = b;
              if (keepCosts && b.totalCostPer1000 === undefined && was.totalCostPer1000 != null)
                kept = { ...kept, totalCostPer1000: was.totalCostPer1000 };
              if (keepMinimums && b.minOrderValue === undefined)
                kept = { ...kept, minOrderValue: was.minOrderValue };
              return kept;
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
       * Approving a spec's prices needs `quotes.approve`, as approving a quote does
       * (OrderlineBOX limits it to the users of Spec Pricing Access, PCKs026).
       */
      setSpecStatus: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          if (input.status === "approved" && !user.can("quotes.approve")) {
            return yield* new Forbidden({ permission: "quotes.approve" });
          }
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
      sendSpecSample: (input) =>
        Effect.gen(function* () {
          const sample = yield* specs.sendSample(input);
          return redactSample(yield* CurrentUser, sample);
        }),
      getSamplePackingSlip: ({ id }) =>
        Effect.gen(function* () {
          const slip = yield* specs.samplePackingSlip(id);
          const user = yield* CurrentUser;
          return new SamplePackingSlip({ ...slip, sample: redactSample(user, slip.sample) });
        }),
      listCustomerPrices: (query) => prices.list(query),
      pageCustomerPrices: (query) => offsetPage(prices.list, query),
      setCustomerPriceBands: (input) => prices.setBands(input),
      listCustomerPriceHistory: (query) => prices.history(query),
      pageCustomerPriceHistory: (query) => offsetPage(prices.history, query),
      getDeliverToPricing: ({ customerPriceId }) =>
        prices.deliverToPricing(customerPriceId).pipe(Effect.flatMap(blankPricingCosts)),
      approveDeliverToPrices: (input) =>
        prices.approveDeliverTo(input).pipe(Effect.flatMap(blankPricingCosts)),
    };
  }),
).pipe(
  Layer.provide(SampleJobs.layer),
  Layer.provide(SpecsLive),
  Layer.provide(StaffAskRepo.layer),
);
