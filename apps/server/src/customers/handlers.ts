import { CustomerRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { QuoteCodes } from "../shared/index.ts";
import { ActivityRepo } from "./ActivityRepo.ts";
import { ContactRepo } from "./ContactRepo.ts";
import { CrmTaskRepo } from "./CrmTaskRepo.ts";
import { CustomerRepo } from "./CustomerRepo.ts";
import { DeliveryAddressRepo } from "./DeliveryAddressRepo.ts";

/** Customer, contact, delivery address and CRM task persistence. Requires `References`. */
export const CustomerReposLive = Layer.mergeAll(
  ContactRepo.layer,
  DeliveryAddressRepo.layer,
  ActivityRepo.layer,
).pipe(Layer.provideMerge(CrmTaskRepo.layer), Layer.provideMerge(CustomerRepo.layer));

export const CustomerHandlers = CustomerRpcs.toLayer(
  Effect.gen(function* () {
    const customers = yield* CustomerRepo;
    const contacts = yield* ContactRepo;
    const addresses = yield* DeliveryAddressRepo;
    const tasks = yield* CrmTaskRepo;
    const activities = yield* ActivityRepo;
    const quoteCodes = yield* QuoteCodes;
    return {
      listCustomers: (input) => customers.list(input),
      getCustomer: ({ code }) => customers.get(code),
      createCustomer: (input) => customers.create(input),
      updateCustomer: (input) => customers.update(input),
      renameCustomer: (input) => customers.rename(input),
      convertProspect: (input) => customers.convertProspect(input),
      recordOnboardingCheck: (input) => customers.recordCheck(input),
      suggestQuoteCode: ({ code }) => quoteCodes.preview(code),

      listContacts: (input) => contacts.list(input),
      createContact: (input) => contacts.create(input),
      updateContact: (input) => contacts.update(input),
      deleteContact: ({ id }) => contacts.remove(id),

      listDeliveryAddresses: (input) => addresses.list(input),
      createDeliveryAddress: (input) => addresses.create(input),
      updateDeliveryAddress: (input) => addresses.update(input),

      listCustomerActivities: (input) => activities.list(input),
      logCustomerActivity: (input) => activities.log(input),

      listCrmTasks: (input) => tasks.list(input),
      createCrmTask: (input) => tasks.create(input),
      updateCrmTask: (input) => tasks.update(input),
      completeCrmTask: (input) => tasks.complete(input),
    };
  }),
).pipe(Layer.provide(CustomerReposLive));
