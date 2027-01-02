import {
  CustomerCode,
  CustomerCodeTaken,
  Forbidden,
  InvalidState,
  ItemPrefixTaken,
  NotFound,
  NotLatestSpecVersion,
  OverReceiptRefused,
  OverShipment,
  Positive,
  ProspectChecksMissing,
  UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { describeError, describeExit, isAlreadyCancelled, wasAnswered } from "../src/lib/errors.ts";

const zz = Schema.decodeUnknownSync(CustomerCode)("ZZTEST");
const GENERIC = "Something went wrong. Try again, and tell IT if it keeps happening.";

describe("describeError", () => {
  it("names the record a NotFound is about, as staff call it", () => {
    expect(describeError(new NotFound({ entity: "WorksOrder", key: "ZZ123" }))).toBe(
      "Job ZZ123 was not found. It may have been deleted.",
    );
    expect(describeError(new NotFound({ entity: "Spec", key: "ZZ-1" }))).toBe(
      "Item ZZ-1 was not found. It may have been deleted.",
    );
  });

  it("knows a cancel refused because it is cancelled already", () => {
    const refused = (message: string) =>
      new InvalidState({ entity: "SalesOrder", key: "1", message });
    expect(isAlreadyCancelled(refused("order is cancelled"))).toBe(true);
    expect(isAlreadyCancelled(refused("Return 4 is already cancelled"))).toBe(true);
    expect(isAlreadyCancelled(refused("order is complete"))).toBe(false);
    expect(isAlreadyCancelled(refused("BOL 4 is cancelled: nothing went out"))).toBe(false);
  });

  it("has a sentence for the errors that used to fall through", () => {
    const cases = [
      new OverShipment({
        orderNo: 5001,
        lineNo: 2,
        requested: 1200,
        allowed: 1100,
        orderedQty: 1000,
        overUnderPct: 10,
      }),
      new OverReceiptRefused({
        poLineId: 1,
        lineNo: 1,
        ordered: 100,
        alreadyReceived: 50,
        receiving: 80,
        maxQuantity: 110,
        tolerancePct: 10,
        message: "too many",
      }),
      new NotLatestSpecVersion({
        partId: 1,
        partNo: "ZZ-BOX-1",
        specNo: "ZZB1000",
        versionNo: 1,
        latestVersionNo: 2,
        latestPartId: 2,
        latestPartNo: "ZZ-BOX-1A",
        message: "not latest",
      }),
      new ProspectChecksMissing({ code: zz, missing: ["credit_application"] }),
      new ItemPrefixTaken({ itemPrefix: "ZZQ", customerCode: "ZZTEST" }),
    ];
    expect(describeError(cases[0])).toContain("at most 1,100 more");
    expect(describeError(cases[1])).toContain("at most 60 more");
    expect(describeError(cases[2])).toContain("ZZB1000.1 is");
    expect(describeError(cases[3])).toBe(
      "Not recorded yet: credit application. Record them, or convert anyway.",
    );
    expect(describeError(cases[4])).toBe(
      "ZZQ is already on ZZTEST's item numbers. Pick other letters.",
    );
  });

  it("ends a server's sentence with a full stop", () => {
    expect(describeError(new ValidationFailed({ message: "Quantity must be positive" }))).toBe(
      "Quantity must be positive.",
    );
    expect(
      describeError(new InvalidState({ entity: "Despatch", key: "1", message: "Already sent." })),
    ).toBe("Already sent.");
  });

  it("names the line of an unknown code in a list of lines", () => {
    expect(describeError(new UnknownReference({ field: "lines[2].taxCode", value: "ZZ" }))).toBe(
      "Line 3: “ZZ” is not a known tax code. Pick one from the list.",
    );
  });

  it("says when the server could not be reached", () => {
    const offline = "Couldn't reach the server. Check your connection and try again.";
    expect(describeError(new TypeError("Failed to fetch"))).toBe(offline);
    expect(describeError({ _tag: "RpcClientError", reason: {} })).toBe(offline);
  });

  it("falls back to a generic sentence for anything else", () => {
    expect(describeError(new Error("boom"))).toBe(GENERIC);
    expect(describeError({ _tag: "SomethingNew" })).toBe(GENERIC);
    expect(describeError(null)).toBe(GENERIC);
  });

  it("lets a screen override the wording of one error", () => {
    const overrides = {
      CustomerCodeTaken: () => "That account code is already taken",
      unknown: () => "Couldn't save the customer.",
    };
    expect(describeError(new CustomerCodeTaken({ code: zz }), overrides)).toBe(
      "That account code is already taken",
    );
    expect(describeError(new Forbidden({ permission: "x" }), overrides)).toBe(
      "Your roles don't allow this. Ask an admin if you need it.",
    );
    expect(describeError(new Forbidden({ permission: "goods.receive" }))).toBe(
      "Your roles don't allow this. It needs Purchasing, Warehouse / Shipping, Manager or Admin.",
    );
    expect(describeError(new Error("boom"), overrides)).toBe("Couldn't save the customer.");
  });

  it("names the box whose value the contract refuses, rather than blaming the system", () => {
    const Payload = Schema.Struct({
      invoiceDate: Schema.String,
      lines: Schema.Array(Schema.Struct({ quantity: Positive })),
    });
    const send = (quantity: number) =>
      describeExit(
        Schema.encodeUnknownExit(Payload)({
          invoiceDate: "",
          lines: [{ quantity: 1 }, { quantity }],
        }),
      );
    expect(send(5)).toBeNull();
    expect(send(1e14)).toBe("Line 2: check the quantity. It can be at most 999,999,999,999.");
    // The RPC client builds the payload with `make`, which throws instead.
    const Machine = Schema.Struct({ runSpeed: Positive });
    const made = Effect.runSyncExit(Effect.sync(() => Machine.make({ runSpeed: 1e14 })));
    expect(describeExit(made)).toBe("Check the run speed. It can be at most 999,999,999,999.");
  });

  it("says what a box takes in plain words, never the program's", () => {
    const Die = Schema.Struct({
      length16ths: Schema.Int.check(Schema.isLessThanOrEqualTo(32_000)),
      from: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^\d{4}-\d\d-\d\d$/))),
    });
    const send = (die: object) => describeExit(Schema.encodeUnknownExit(Die)(die));
    expect(send({ length16ths: 99_999 })).toBe('Check the length. It can be at most 2,000".');
    expect(send({ length16ths: 1.5 })).toBe("Check the length. It must be a whole number.");
    expect(send({ length16ths: 16, from: "02/30" })).toBe(
      "Check the from. RL One can't read what is there.",
    );
    // A quote's typed prices go by their quantity, which is not what is wrong.
    const Prices = Schema.Struct({ priceOverrides: Schema.Record(Schema.String, Positive) });
    expect(
      describeExit(Schema.encodeUnknownExit(Prices)({ priceOverrides: { "1000": 1e14 } })),
    ).toBe("Check the price each for 1,000. It can be at most 999,999,999,999.");
    expect(send({ length16ths: Number.NaN })).not.toMatch(/NaN|16ths|RegExp/);
  });

  it("calls a box what its label does, not what the contract does", () => {
    const names = {
      lbsPerMsf: "weight",
      burstLbs: "Mullen burst",
      palletQty: "quantity per pallet",
      maxOrderQty: "largest order quantity",
      operators: "crew",
      unitCost: "cost per unit",
      oversPct: "overs",
    };
    for (const [field, name] of Object.entries(names)) {
      const Saved = Schema.Struct({ [field]: Positive });
      expect(describeExit(Schema.encodeUnknownExit(Saved)({ [field]: 1e14 }))).toBe(
        `Check the ${name}. It can be at most 999,999,999,999.`,
      );
    }
  });

  it("knows a refusal from a call that never got through", () => {
    expect(wasAnswered(Cause.fail(new NotFound({ entity: "Driver", key: "ZZ" })))).toBe(true);
    expect(wasAnswered(Cause.die(new TypeError("Failed to fetch")))).toBe(false);
  });
});
