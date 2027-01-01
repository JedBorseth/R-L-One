import { CurrentUser, Supplier, SupplierRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { offsetPage } from "../shared/Paging.ts";
import { SupplierRepo } from "./SupplierRepo.ts";

/** What a supplier charges for a small order is a cost: blanked without `costs.view`. */
const seen = (supplier: Supplier) =>
  CurrentUser.useSync((user) =>
    user.can("costs.view") || supplier.boardSmallOrderPremium === null
      ? supplier
      : new Supplier({ ...supplier, boardSmallOrderPremium: null }),
  );

const seenAll = (suppliers: ReadonlyArray<Supplier>) => Effect.forEach(suppliers, seen);

export const SupplierHandlers = SupplierRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* SupplierRepo;
    return {
      listSuppliers: (input) => Effect.flatMap(repo.list(input), seenAll),
      pageSuppliers: (input) =>
        offsetPage((page: typeof input) => Effect.flatMap(repo.list(page), seenAll), input),
      getSupplier: ({ code }) => Effect.flatMap(repo.get(code), seen),
      createSupplier: (input) => Effect.flatMap(repo.create(input), seen),
      updateSupplier: (input) => Effect.flatMap(repo.update(input), seen),
      renameSupplier: (input) => Effect.flatMap(repo.rename(input), seen),

      listSupplierContacts: (input) => repo.listContacts(input),
      createSupplierContact: (input) => repo.createContact(input),
      updateSupplierContact: (input) => repo.updateContact(input),
      deleteSupplierContact: ({ id }) => repo.deleteContact(id),

      listSupplierAddresses: (input) => repo.listAddresses(input),
      createSupplierAddress: (input) => repo.createAddress(input),
      updateSupplierAddress: (input) => repo.updateAddress(input),
      deleteSupplierAddress: ({ id }) => repo.deleteAddress(id),
    };
  }),
).pipe(Layer.provide(SupplierRepo.layer));
