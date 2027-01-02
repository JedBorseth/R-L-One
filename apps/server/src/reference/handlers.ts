import {
  CurrentUser,
  Forbidden,
  invoicingCodeKinds,
  OutsideProcessContract,
  type ReferenceCodeKind,
  ReferenceRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ContractRepo } from "./ContractRepo.ts";
import { LeadTimesRepo } from "./LeadTimesRepo.ts";
import { OrderEntrySettingsRepo } from "./OrderEntrySettingsRepo.ts";
import { ProvinceTaxRepo } from "./ProvinceTaxRepo.ts";
import { ReferenceRepo } from "./ReferenceRepo.ts";
import { keepHiddenAttributes, redactReferenceCode } from "./redact.ts";

export const ReferenceHandlers = ReferenceRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* ReferenceRepo;
    const contracts = yield* ContractRepo;
    const leadTimes = yield* LeadTimesRepo;
    const orderEntry = yield* OrderEntrySettingsRepo;
    const provinceTax = yield* ProvinceTaxRepo;
    /** Supplier costs are blanked for staff without `costs.view`. */
    const redactContract = Effect.fn("ReferenceHandlers.redactContract")(function* (
      contract: OutsideProcessContract,
    ) {
      const user = yield* CurrentUser;
      return user.can("costs.view")
        ? contract
        : new OutsideProcessContract({ ...contract, cost: null });
    });
    /**
     * Setup edits every code table; staff who only invoice (`invoicing.edit`) keep the income
     * accounts and charge items, and nothing else. Gives the user.
     */
    const mayEdit = Effect.fn("ReferenceHandlers.mayEdit")(function* (kind: ReferenceCodeKind) {
      const user = yield* CurrentUser;
      if (
        user.can("setup.edit") ||
        (user.can("invoicing.edit") && invoicingCodeKinds.includes(kind))
      )
        return user;
      return yield* new Forbidden({ permission: "setup.edit" });
    });
    return {
      listReferenceCodes: (input) =>
        Effect.zipWith(CurrentUser, repo.list(input), (user, codes) =>
          codes.map((code) => redactReferenceCode(user, code)),
        ),
      upsertReferenceCode: (input) =>
        Effect.gen(function* () {
          const user = yield* mayEdit(input.kind);
          const { kind, code, attributes } = input;
          const saved = yield* repo.upsert(
            attributes === undefined
              ? input
              : {
                  ...input,
                  attributes: keepHiddenAttributes(
                    user,
                    kind,
                    attributes,
                    (yield* repo.get(kind, code))?.attributes,
                  ),
                },
          );
          return redactReferenceCode(user, saved);
        }),
      setReferenceCodeActive: ({ kind, code, active }) =>
        Effect.gen(function* () {
          const user = yield* mayEdit(kind);
          return redactReferenceCode(user, yield* repo.setActive(kind, code, active));
        }),
      referenceCodeUses: ({ kind, code }) => repo.uses(kind, code),
      listOutsideProcessContracts: ({ processCode }) =>
        contracts.list(processCode).pipe(Effect.flatMap(Effect.forEach(redactContract))),
      upsertOutsideProcessContract: (input) =>
        contracts.upsert(input).pipe(Effect.flatMap(redactContract)),
      deleteOutsideProcessContract: ({ processCode, supplierCode }) =>
        contracts.remove(processCode, supplierCode),
      getLeadTimes: () => leadTimes.get,
      setLeadTimes: (input) => leadTimes.set(input),
      proposedDueDate: (input) =>
        leadTimes.proposedDueOn(input).pipe(Effect.map((dueOn) => ({ dueOn }))),
      getOrderEntrySettings: () => orderEntry.get,
      setOrderEntrySettings: (input) => orderEntry.set(input),
      listProvinceTaxCodes: () => provinceTax.list,
      saveProvinceTaxCodes: ({ codes }) =>
        Effect.flatMap(CurrentUser, (user) => provinceTax.save(codes, user.id)),
      taxForShipTo: (input) => provinceTax.forShipTo(input),
      listNumberSequences: () => repo.listSequences,
      setNumberSequence: ({ name, nextValue }) => repo.setSequence(name, nextValue),
    };
  }),
).pipe(
  Layer.provide([
    ReferenceRepo.layer,
    ContractRepo.layer,
    LeadTimesRepo.layer,
    OrderEntrySettingsRepo.layer,
    ProvinceTaxRepo.layer,
  ]),
);
