import { expect, layer } from "@effect/vitest";
import {
  type CustomerCode,
  RlOneRpcs,
  type Role,
  type StaffUser,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { as, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Asking a colleague for a step only their role may do (docs/notifications.md). Each test rolls
 * back: a request goes to everyone of a role, the staff of tests running beside it too.
 */

const staff = (name: string, roles: ReadonlyArray<Role>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("A").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

const setUp = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const desk = yield* staff("ZZ Desk", ["orderdesk"]);
  const quoting = yield* staff("ZZ Quoting", ["estimating"]);
  const warehouse = yield* staff("ZZ Warehouse", ["warehouse"]);
  const accounts = yield* staff("ZZ Accounts", ["accounts"]);
  const customerCode = (yield* fixtures.customer(zz("AK"), {
    name: "ZZ Asking Co",
  })) as CustomerCode;
  const bell = (user: StaffUser) =>
    client.listNotifications({}).pipe(
      as(user),
      Effect.map((page) => page.notifications.map((n) => n.excerpt)),
    );
  const asked = (user: StaffUser) =>
    client.listStaffAsks().pipe(
      as(user),
      Effect.map((all) => all.map((a) => a.recordKey)),
    );
  return { sql, client, desk, quoting, warehouse, accounts, customerCode, bell, asked };
});

layer(testLayer(RpcHandlers), { timeout: 30_000 })("asking a colleague", (it) => {
  it.effect("asks who can approve an item, once, and tells the asker when it is approved", () =>
    Effect.gen(function* () {
      const t = yield* setUp;
      const { specNo } = yield* t.client.createSpec({
        customerCode: t.customerCode,
        description: "ZZ asked carton",
        length16ths: 200,
        width16ths: 160,
        depth16ths: 128,
      });
      yield* t.client.setSpecQtyBreaks({ specNo, breaks: [{ quantity: 100, priceEach: 1.5 }] });
      const about = { kind: "approveItem", recordKey: specNo } as const;
      expect(yield* t.client.getStaffAsk(about).pipe(as(t.desk))).toBeNull();

      const ask = yield* t.client.askStaff(about).pipe(as(t.desk));
      expect(ask).toMatchObject({ askedBy: "ZZ Desk", path: `/specs/${specNo}` });
      expect(ask.label).toContain("ZZ Asking Co");
      expect(ask.told).toContain("ZZ Quoting");
      expect(ask.told).not.toContain("ZZ Warehouse");
      expect(yield* t.bell(t.quoting)).toEqual([
        "ZZ Desk asked you to approve it, so it can be ordered",
      ]);
      expect(yield* t.asked(t.quoting)).toContain(specNo);
      expect(yield* t.asked(t.warehouse)).toEqual([]);

      // Again, by anyone: the same request, and nobody is told twice.
      const other = yield* staff("ZZ Other desk", ["orderdesk"]);
      expect((yield* t.client.askStaff(about).pipe(as(other))).askedBy).toBe("ZZ Desk");
      expect((yield* t.client.askStaff(about).pipe(as(t.desk))).id).toBe(ask.id);
      expect(yield* t.bell(t.quoting)).toHaveLength(1);

      yield* t.client.setSpecStatus({ specNo, status: "approved" }).pipe(as(t.quoting));
      expect(yield* t.client.getStaffAsk(about).pipe(as(t.desk))).toBeNull();
      expect(yield* t.asked(t.quoting)).not.toContain(specNo);
      // Dealt with, so it leaves the bell; the person who asked hears of it.
      expect(yield* t.bell(t.quoting)).toEqual([]);
      expect(yield* t.bell(t.desk)).toEqual(["Approved by ZZ Quoting: it can be ordered now"]);

      const late = yield* t.client.askStaff(about).pipe(as(t.desk), Effect.flip);
      expect(late).toMatchObject({
        _tag: "InvalidState",
        message: "This item is not waiting for approval",
      });
    }).pipe(rolledBack),
  );

  it.effect("asks for terms with a note, and closes when they are set", () =>
    Effect.gen(function* () {
      const t = yield* setUp;
      const about = { kind: "customerTerms", recordKey: t.customerCode } as const;
      const silent = yield* t.client.askStaff(about).pipe(as(t.desk), Effect.flip);
      expect(silent).toMatchObject({ _tag: "ValidationFailed" });
      yield* t.client.askStaff({ ...about, note: "ZZ limit of 5,000" }).pipe(as(t.desk));
      expect(yield* t.bell(t.accounts)).toEqual([
        "ZZ Desk asked you to change its credit or terms: ZZ limit of 5,000",
      ]);
      yield* t.sql`UPDATE customers SET credit_limit = 5000 WHERE code = ${t.customerCode}`;
      expect(yield* t.client.getStaffAsk(about).pipe(as(t.desk))).toBeNull();
      expect(yield* t.asked(t.accounts)).not.toContain(t.customerCode);
    }).pipe(rolledBack),
  );

  it.effect("lets whoever is asked, or asked it, take it off the list, and nobody else", () =>
    Effect.gen(function* () {
      const t = yield* setUp;
      const about = { kind: "customerTerms", recordKey: t.customerCode } as const;
      const { id } = yield* t.client.askStaff({ ...about, note: "ZZ Net 30" }).pipe(as(t.desk));
      const refused = yield* t.client.closeStaffAsk({ id }).pipe(as(t.quoting), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "credit.edit" });
      yield* t.client.closeStaffAsk({ id }).pipe(as(t.accounts));
      expect(yield* t.client.getStaffAsk(about).pipe(as(t.desk))).toBeNull();
      expect(yield* t.bell(t.accounts)).toEqual([]);
    }).pipe(rolledBack),
  );

  it.effect("refuses a record that isn't there, and one the asker may not open", () =>
    Effect.gen(function* () {
      const t = yield* setUp;
      const missing = yield* t.client
        .askStaff({ kind: "receiveGoods", recordKey: "999999999" })
        .pipe(as(t.warehouse), Effect.flip);
      expect(missing).toMatchObject({ _tag: "NotFound" });
      const closed = yield* t.client
        .askStaff({ kind: "customerTerms", recordKey: t.customerCode, note: "ZZ" })
        .pipe(as(t.warehouse), Effect.flip);
      expect(closed).toMatchObject({ _tag: "Forbidden" });
    }).pipe(rolledBack),
  );

  it.effect("gives a shipper the customer's hours and addresses, and not its account", () =>
    Effect.gen(function* () {
      const t = yield* setUp;
      yield* t.sql`
        UPDATE customers SET delivery_instructions = 'ZZ receiving 8 to 2' WHERE code = ${t.customerCode}`;
      const shipping = yield* t.client
        .getShippingCustomer({ customerCode: t.customerCode })
        .pipe(as(t.warehouse));
      expect(shipping).toMatchObject({
        name: "ZZ Asking Co",
        deliveryInstructions: "ZZ receiving 8 to 2",
      });
      // The customer's account itself stays closed to them.
      const account = yield* t.client
        .getCustomer({ code: t.customerCode })
        .pipe(as(t.warehouse), Effect.flip);
      expect(account).toMatchObject({ _tag: "Forbidden" });
    }).pipe(rolledBack),
  );
});
