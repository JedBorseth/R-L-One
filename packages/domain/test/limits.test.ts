import * as Schema from "effect/Schema";
import type * as SchemaAST from "effect/SchemaAST";
import { describe, expect, it } from "vitest";
import { isSave, LIMITS, RlOneRpcs, RPC_PERMISSIONS, type RpcName } from "../src/index.ts";

/** A record's number or place in a list: looked up, never counted with. */
const NAMES_A_RECORD =
  /(^|\.)(id|ids|no|nos|seq|seqs|version|revision|sort|sortOrder|sequenceOnDay|nextValue|from|to|add|remove|replaces|basedOn|withSignedBol|countsSeen)(\[\w*\])?$|(Ids?|Nos?|Seqs?|Ref|Version|Revision)(\[\w*\])?$/;
/** What the screen last showed, sent back to compare: it may be a record from before the limits. */
const SEEN_BEFORE = /\.(seen|was|before|opened|confirmMoved|sheet)(\[\w*\])?(\.|$)/;
/** Bands that run to "any size": the last one of a price list ends in nines. */
const TO_ANY_SIZE = /\.(fromFt2|toFt2|minBoardFt2)$/;

interface Taken {
  readonly rpc: string;
  readonly path: string;
  readonly most: number;
}

type Check = { readonly _tag: string; readonly checks?: ReadonlyArray<Check> } & {
  readonly annotations?: Record<string, unknown> | undefined;
};

/** The most a schema's checks let through. */
const mostOf = (checks: ReadonlyArray<Check> | undefined): number =>
  Math.min(
    Number.POSITIVE_INFINITY,
    ...(checks ?? []).map((check) => {
      if (check.checks) return mostOf(check.checks);
      const { limit, representation } = (check.annotations ?? {}) as {
        readonly limit?: keyof typeof LIMITS;
        readonly representation?: { readonly payload?: { readonly maximum?: number } | null };
      };
      return limit
        ? LIMITS[limit]
        : Number(representation?.payload?.maximum ?? Number.POSITIVE_INFINITY);
    }),
  );

/** Every number in what an RPC takes, with the most it lets through. */
const numbersOf = (rpc: string, top: SchemaAST.AST): ReadonlyArray<Taken> => {
  const found: Array<Taken> = [];
  const walk = (ast: SchemaAST.AST, path: string, held: number, above: ReadonlyArray<unknown>) => {
    if (above.includes(ast)) return;
    const most = Math.min(held, mostOf(ast.checks as ReadonlyArray<Check> | undefined));
    const into = (next: SchemaAST.AST, at: string) => walk(next, at, most, [...above, ast]);
    if (ast._tag === "Number") found.push({ rpc, path, most });
    if (ast._tag === "Objects") {
      for (const field of ast.propertySignatures) into(field.type, `${path}.${String(field.name)}`);
      for (const field of ast.indexSignatures) into(field.type, `${path}[*]`);
    }
    if (ast._tag === "Arrays") {
      for (const each of [...ast.elements, ...ast.rest]) into(each, `${path}[]`);
    }
    if (ast._tag === "Union") for (const each of ast.types) into(each, path);
    if (ast._tag === "Suspend") into(ast.thunk(), path);
  };
  walk(top, "", Number.POSITIVE_INFINITY, []);
  return found;
};

const saves = [...RlOneRpcs.requests].filter(
  // The customer's own pages (`/s/`) save too, and are not signed in.
  ([name]) => !(name in RPC_PERMISSIONS) || isSave(name as RpcName),
);
const numbers = saves.flatMap(([name, rpc]) => numbersOf(name, rpc.payloadSchema.ast));

describe("the most a number can be", () => {
  it("limits every quantity, size, price, weight and time a save takes", () => {
    expect(numbers.length).toBeGreaterThan(1000);
    expect(
      numbers
        .filter(({ path }) => !NAMES_A_RECORD.test(path) && !SEEN_BEFORE.test(path))
        .filter(({ path }) => !TO_ANY_SIZE.test(path))
        .filter(({ most }) => most > LIMITS.amount)
        .map(({ rpc, path }) => `${rpc}${path}`),
      'give it a limit: `Positive.check(atMost("quantity"))` (LIMITS in packages/domain/src/Common.ts)',
    ).toEqual([]);
  });

  it("refuses a quantity of anything over ten million", () => {
    const QUANTITY = /(quantity|quantityDelta|Qty)$/;
    expect(
      numbers
        .filter(({ path }) => QUANTITY.test(path) && !SEEN_BEFORE.test(path))
        .filter(({ most }) => most > LIMITS.quantity)
        .map(({ rpc, path }) => `${rpc}${path}`),
    ).toEqual([]);
  });

  const takes = (name: RpcName, payload: unknown) => {
    const rpc = RlOneRpcs.requests.get(name);
    if (!rpc) throw new Error(`no RPC called ${name}`);
    return Schema.is(rpc.payloadSchema as Schema.Top)(payload);
  };

  it.each<[RpcName, string, (n: number) => unknown, number]>([
    ["correctBooking", "good count", (goodQty) => ({ bookingId: 1, goodQty }), 10_000_000],
    ["correctBooking", "minus count", (n) => ({ bookingId: 1, goodQty: -n }), 10_000_000],
    ["correctBooking", "run hours", (runHours) => ({ bookingId: 1, runHours }), 1_000],
    ["updateMachine", "crew", (operators) => ({ code: "ZZ1", operators }), 1_000],
    ["updateMachine", "sheet", (n) => ({ code: "ZZ1", maxChop16ths: n }), 160_000],
    ["recordOrderPayment", "payment", (amount) => payment(amount), 100_000_000],
  ])("%s takes a %s up to its limit", (name, _what, payload, most) => {
    expect(takes(name, payload(most))).toBe(true);
    expect(takes(name, payload(most + 1))).toBe(false);
  });
});

const payment = (amount: number) => ({
  orderNo: 1,
  kind: "payment",
  amount,
  receivedOn: "2026-12-31",
});
