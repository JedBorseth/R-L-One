import { CurrentUser, CustomerRpcs, type StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ItemNumbers } from "../shared/index.ts";
import { ActivityRepo } from "./ActivityRepo.ts";
import { ContactRepo } from "./ContactRepo.ts";
import { CrmTaskRepo } from "./CrmTaskRepo.ts";
import { CustomerRepo } from "./CustomerRepo.ts";
import { DeliveryAddressRepo } from "./DeliveryAddressRepo.ts";
import {
  redactCrmTask,
  redactCrmTaskCompletion,
  redactCustomer,
  redactLoggedActivity,
} from "./redact.ts";

/** Runs `effect` and blanks what the caller may not see with `redact`. */
const visible =
  <A>(redact: (user: StaffUser, a: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const result = yield* effect;
      return redact(yield* CurrentUser, result);
    });

const each =
  <A>(redact: (user: StaffUser, a: A) => A) =>
  (user: StaffUser, rows: ReadonlyArray<A>): ReadonlyArray<A> =>
    rows.map((row) => redact(user, row));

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
    const itemNumbers = yield* ItemNumbers;
    return {
      listCustomers: (input) => customers.list(input),
      getCustomer: ({ code }) => customers.get(code).pipe(visible(redactCustomer)),
      createCustomer: (input) => customers.create(input).pipe(visible(redactCustomer)),
      updateCustomer: (input) => customers.update(input).pipe(visible(redactCustomer)),
      renameCustomer: (input) => customers.rename(input).pipe(visible(redactCustomer)),
      convertProspect: (input) => customers.convertProspect(input).pipe(visible(redactCustomer)),
      recordOnboardingCheck: (input) => customers.recordCheck(input).pipe(visible(redactCustomer)),
      suggestItemPrefix: ({ code }) => itemNumbers.previewPrefix(code),

      listContacts: (input) => contacts.list(input),
      createContact: (input) => contacts.create(input),
      updateContact: (input) => contacts.update(input),
      deleteContact: ({ id }) => contacts.remove(id),

      listDeliveryAddresses: (input) => addresses.list(input),
      createDeliveryAddress: (input) => addresses.create(input),
      updateDeliveryAddress: (input) => addresses.update(input),

      listCustomerActivities: (input) => activities.list(input),
      logCustomerActivity: (input) => activities.log(input).pipe(visible(redactLoggedActivity)),

      listCrmTasks: (input) => tasks.list(input).pipe(visible(each(redactCrmTask))),
      createCrmTask: (input) => tasks.create(input).pipe(visible(redactCrmTask)),
      updateCrmTask: (input) => tasks.update(input).pipe(visible(redactCrmTask)),
      completeCrmTask: (input) => tasks.complete(input).pipe(visible(redactCrmTaskCompletion)),
    };
  }),
).pipe(Layer.provide(CustomerReposLive));
