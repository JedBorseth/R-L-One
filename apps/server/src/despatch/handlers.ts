import {
  CurrentUser,
  type DespatchableLine,
  type DespatchDetail,
  DespatchRpcs,
  type DespatchSummary,
  Forbidden,
  type StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { nameOnly, seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { DespatchService } from "./DespatchService.ts";
import { ProofOfDeliveryStore } from "./ProofOfDeliveryStore.ts";

/**
 * Despatch notes carry no prices; only the total of the invoice each one raised is a selling
 * value, blanked for staff without `prices.view`.
 */
const visible = <E, R>(effect: Effect.Effect<DespatchDetail, E, R>) =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    const despatch = withoutContactDetails(user, yield* effect);
    return user.can("prices.view") ? despatch : { ...despatch, invoiceTotal: null };
  });

/**
 * Staff without `contacts.view` (the shop floor) see where the goods went by name only: no
 * street, city, post code or phone, and no phone numbers or emails in the delivery
 * instructions. The pallet label needs only the delivery address's name.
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
        },
        invoiceAddress: nameOnly(d.invoiceAddress),
        deliveryInstructions: withoutContacts(d.deliveryInstructions),
      };

/** Without `contacts.view`, a line names its delivery address but not the city or credit. */
const visibleLines = <E, R>(effect: Effect.Effect<ReadonlyArray<DespatchableLine>, E, R>) =>
  Effect.gen(function* () {
    const lines = yield* effect;
    if (seesContacts(yield* CurrentUser)) return lines;
    return lines.map((l) => ({
      ...l,
      creditStatus: null,
      deliveryAddressCity: l.deliveryAddressCity === null ? null : "",
    }));
  });

const visibleAll = <E, R>(effect: Effect.Effect<ReadonlyArray<DespatchSummary>, E, R>) =>
  Effect.gen(function* () {
    const despatches = yield* effect;
    return (yield* CurrentUser).can("prices.view")
      ? despatches
      : despatches.map((d) => ({ ...d, invoiceTotal: null }));
  });

export const DespatchHandlers = DespatchRpcs.toLayer(
  Effect.gen(function* () {
    const despatches = yield* DespatchService;
    const proofs = yield* ProofOfDeliveryStore;
    return {
      listDespatchableLines: (input) => visibleLines(despatches.listDespatchable(input)),
      createDespatch: (input) => visible(despatches.create(input)),
      cancelDespatch: ({ despatchNo, reason }) => visible(despatches.cancel(despatchNo, reason)),
      listDespatches: (input) => visibleAll(despatches.list(input)),
      getDespatch: ({ despatchNo }) => visible(despatches.get(despatchNo)),
      setDespatchBlind: ({ despatchNo, blind }) => visible(despatches.setBlind(despatchNo, blind)),
      setDespatchDelivery: (input) => visible(despatches.setDelivery(input)),
      uploadProofOfDelivery: (input) => proofs.upload(input),
      /**
       * The signed scan shows the consignee's address and signature, which a file can't be
       * blanked of, so it also needs `contacts.view`.
       */
      getProofOfDelivery: ({ despatchNo }) =>
        Effect.gen(function* () {
          if (!seesContacts(yield* CurrentUser)) {
            return yield* new Forbidden({ permission: "contacts.view" });
          }
          return yield* proofs.get(despatchNo);
        }),
    };
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      DespatchService.layer.pipe(Layer.provide(InvoiceStore.layer)),
      ProofOfDeliveryStore.layer,
    ),
  ),
);
