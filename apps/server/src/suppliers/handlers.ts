import { SupplierRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { offsetPage } from "../shared/Paging.ts";
import { SupplierRepo } from "./SupplierRepo.ts";

export const SupplierHandlers = SupplierRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* SupplierRepo;
    return {
      listSuppliers: (input) => repo.list(input),
      pageSuppliers: (input) => offsetPage(repo.list, input),
      getSupplier: ({ code }) => repo.get(code),
      createSupplier: (input) => repo.create(input),
      updateSupplier: (input) => repo.update(input),
      renameSupplier: (input) => repo.rename(input),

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
