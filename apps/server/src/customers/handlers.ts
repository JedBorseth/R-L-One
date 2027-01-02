import {
  type CompleteCrmTaskInput,
  type CreateCustomerInput,
  type CrmTask,
  CrmTaskCompletion,
  CustomerRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { RouteOps } from "../estimating/RouteOps.ts";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuoteRepo } from "../quoting/QuoteRepo.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { shownBy } from "../shared/Contacts.ts";
import { ItemNumbers } from "../shared/index.ts";
import { offsetPage, onRows } from "../shared/Paging.ts";
import { invalid, needs } from "../shared/refusals.ts";
import { atomic } from "../shared/rows.ts";
import { SpecRepo } from "../specs/SpecRepo.ts";
import { ActivityRepo } from "./ActivityRepo.ts";
import { ContactRepo } from "./ContactRepo.ts";
import { CrmTaskRepo } from "./CrmTaskRepo.ts";
import { CustomerMerge } from "./CustomerMerge.ts";
import { CustomerRepo } from "./CustomerRepo.ts";
import { DeliveryAddressRepo } from "./DeliveryAddressRepo.ts";
import {
  redactCrmTask,
  redactCrmTaskCompletion,
  redactCustomer,
  redactLoggedActivity,
} from "./redact.ts";

/**
 * An account's credit status, prepaid orders, credit limit and terms are accounting's to set
 * (`credit.edit`); sales keep the rest of the account (docs/departures.md, "Fixed roles, not
 * security groups").
 */
const CREDIT_FIELDS = ["creditStatus", "prepayOrders", "creditLimit", "paymentTerms"] as const;

const mayKeepCredit = needs("credit.edit");

const seenTasks = shownBy((user, rows: ReadonlyArray<CrmTask>) =>
  rows.map((row) => redactCrmTask(user, row)),
);

/** "Zoe Anne Zed" as a contact's forename and surname: the last word is the surname. */
const nameParts = (name: string) => {
  const words = name.trim().split(/\s+/);
  return { surname: words.at(-1)!, forename: words.slice(0, -1).join(" ") };
};

/** Customer, contact, delivery address and CRM task persistence. Requires `References`. */
const CustomerReposLive = Layer.mergeAll(
  ContactRepo.layer,
  DeliveryAddressRepo.layer,
  ActivityRepo.layer,
  CustomerMerge.layer,
).pipe(Layer.provideMerge(CrmTaskRepo.layer), Layer.provideMerge(CustomerRepo.layer));

export const CustomerHandlers = CustomerRpcs.toLayer(
  Effect.gen(function* () {
    const customers = yield* CustomerRepo;
    const merging = yield* CustomerMerge;
    const contacts = yield* ContactRepo;
    const addresses = yield* DeliveryAddressRepo;
    const tasks = yield* CrmTaskRepo;
    const activities = yield* ActivityRepo;
    const itemNumbers = yield* ItemNumbers;
    const specs = yield* SpecRepo;
    const quotes = yield* QuoteRepo;
    const sql = yield* SqlClient.SqlClient;

    /**
     * Completes a task and, with `specStatus`, sets its spec live or dead in the same
     * transaction (OrderlineBOX's completion actions E and B), or, with `quoteStatus`, marks
     * its quote lost. Either changes more than the task, so it also needs `estimating.edit`.
     */
    const completeTask = Effect.fn("CustomerHandlers.completeCrmTask")(function* (
      input: CompleteCrmTaskInput,
    ) {
      const { specStatus, quoteStatus, lostReasonCode } = input;
      if (specStatus === undefined && quoteStatus === undefined) {
        if (lostReasonCode !== undefined) {
          return yield* invalid(
            "A lost reason is only given when the item is set dead or the quote is lost",
          );
        }
        return yield* tasks.complete(input);
      }
      yield* needs("estimating.edit");
      return yield* Effect.gen(function* () {
        const done = yield* tasks.complete(input);
        if (quoteStatus !== undefined) {
          const { quoteNo } = done.completed;
          if (quoteNo === null || specStatus !== undefined) {
            return yield* invalid("Only a quote's follow-up can mark its quote lost");
          }
          yield* quotes.setStatus({
            quoteNo,
            status: quoteStatus,
            ...(lostReasonCode === undefined ? {} : { lostReasonCode }),
            ...(input.completionNote === undefined ? {} : { note: input.completionNote }),
          });
          return new CrmTaskCompletion({ ...done, quoteStatus });
        }
        const specNo = done.completed.specNo;
        if (specNo === null || specStatus === undefined) {
          return yield* invalid("Only a task on an item can set the item live or dead");
        }
        const spec = yield* specs.setStatus({
          specNo,
          status: specStatus,
          ...(lostReasonCode === undefined ? {} : { lostReasonCode }),
        });
        return new CrmTaskCompletion({ ...done, specStatus: spec.status });
      }).pipe(atomic(sql));
    });

    /**
     * Opens the account and, with `shipTo`, its default delivery address and, with `buyer`, its
     * first contact, in one transaction: either all of them exist afterwards or none does.
     */
    const createCustomer = Effect.fn("CustomerHandlers.createCustomer")(function* (
      input: CreateCustomerInput,
    ) {
      const { shipTo, buyer, ...account } = input;
      return yield* Effect.gen(function* () {
        const customer = yield* customers.create(account);
        if (shipTo) {
          yield* addresses
            .create({ customerCode: customer.code, ...shipTo, isDefault: true })
            .pipe(Effect.catchTag("CustomerNotFound", Effect.die));
        }
        if (buyer) {
          const { name, ...details } = buyer;
          yield* contacts
            .create({
              customerCode: customer.code,
              ...nameParts(name),
              jobTitle: "Buyer",
              ...details,
            })
            .pipe(Effect.catchTag("CustomerNotFound", Effect.die));
        }
        return customer;
      }).pipe(atomic(sql));
    });

    return {
      listCustomers: (input) => customers.list(input),
      pageCustomers: (input) => customers.page(input),
      customerListSummary: () => customers.summary(),
      getCustomer: ({ code }) => customers.get(code).pipe(shownBy(redactCustomer)),
      createCustomer: (input) =>
        Effect.gen(function* () {
          if (CREDIT_FIELDS.some((field) => input[field] !== undefined)) yield* mayKeepCredit;
          return yield* createCustomer(input);
        }).pipe(shownBy(redactCustomer)),
      updateCustomer: (input) =>
        Effect.gen(function* () {
          // Which account is the house account changes how its items sell: setup only.
          if (input.houseAccount !== undefined) yield* needs("setup.edit");
          // A form sends the credit fields it opened with: only a change needs the permission.
          if (CREDIT_FIELDS.some((field) => input[field] !== undefined)) {
            const current = yield* customers.get(input.code);
            const same = (a: string | number | null, b: string | number | null) =>
              typeof a === "string" && typeof b === "string" ? a.trim() === b.trim() : a === b;
            const changed = CREDIT_FIELDS.some((field) => {
              const value = input[field];
              return value !== undefined && !same(value, current[field]);
            });
            if (changed) yield* mayKeepCredit;
          }
          if (input.moveFollowUps !== true) return yield* customers.update(input);
          return yield* Effect.gen(function* () {
            const { repCode } = yield* customers.get(input.code);
            const customer = yield* customers.update(input);
            yield* tasks.moveToRep(customer.code, repCode);
            return customer;
          }).pipe(atomic(sql));
        }).pipe(shownBy(redactCustomer)),
      renameCustomer: (input) => customers.rename(input).pipe(shownBy(redactCustomer)),
      previewCustomerMerge: (input) => merging.preview(input),
      mergeCustomers: (input) => merging.merge(input).pipe(shownBy(redactCustomer)),
      convertProspect: (input) => customers.convertProspect(input).pipe(shownBy(redactCustomer)),
      recordOnboardingCheck: (input) => customers.recordCheck(input).pipe(shownBy(redactCustomer)),
      suggestItemPrefix: ({ code }) => itemNumbers.previewPrefix(code),

      listContacts: (input) => contacts.list(input),
      createContact: (input) => contacts.create(input),
      updateContact: (input) => contacts.update(input),
      deleteContact: ({ id }) => contacts.remove(id),

      listDeliveryAddresses: (input) => addresses.list(input),
      createDeliveryAddress: (input) => addresses.create(input),
      updateDeliveryAddress: (input) => addresses.update(input),

      listCustomerActivities: (input) => activities.list(input),
      logCustomerActivity: (input) => activities.log(input).pipe(shownBy(redactLoggedActivity)),

      listCrmTasks: (input) => tasks.list(input).pipe(seenTasks),
      pageCrmTasks: (input) => onRows(offsetPage(tasks.list, input), seenTasks),
      createCrmTask: (input) => tasks.create(input).pipe(shownBy(redactCrmTask)),
      updateCrmTask: (input) => tasks.update(input).pipe(shownBy(redactCrmTask)),
      completeCrmTask: (input) => completeTask(input).pipe(shownBy(redactCrmTaskCompletion)),
      deleteCrmTask: ({ id }) => tasks.remove(id),
    };
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      CustomerReposLive,
      SpecRepo.layer.pipe(Layer.provide(RouteOps.layer)),
      QuoteRepo.layer.pipe(
        Layer.provide(QuotingSetupRepo.layer),
        Layer.provide(QuoteEngines.layer),
      ),
    ),
  ),
);
