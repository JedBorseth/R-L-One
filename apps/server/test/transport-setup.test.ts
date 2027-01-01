import { expect, layer } from "@effect/vitest";
import { CustomerRpcs, SupplierRpcs, TransportSetupRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import { CustomerHandlers } from "../src/customers/handlers.ts";
import { SupplierHandlers } from "../src/suppliers/handlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

const client = RpcTest.makeClient(TransportSetupRpcs);

layer(testLayer(Layer.mergeAll(TransportSetupHandlers, CustomerHandlers, SupplierHandlers)))(
  "transport setup RPCs",
  (it) => {
    it.effect("keeps drivers, and trucks with their spots, weight and usual driver", () =>
      Effect.gen(function* () {
        const rpc = yield* client;
        const code = zz("D");
        const email = `${code.toLowerCase()}@rlpackaging.ca`;
        const driver = yield* rpc.saveDriver({
          code,
          name: " ZZ Driver ",
          mobile: "555-0100",
          email,
        });
        expect(driver).toEqual({
          code,
          name: "ZZ Driver",
          mobile: "555-0100",
          email,
          active: true,
        });
        // Another driver can't sign in with the same account.
        const taken = yield* rpc
          .saveDriver({ code: zz("D"), name: "ZZ Other", email })
          .pipe(Effect.flip);
        expect(taken._tag).toBe("ValidationFailed");
        // Leaving a field out keeps it.
        expect(yield* rpc.saveDriver({ code, name: "ZZ Driver Two" })).toMatchObject({
          mobile: "555-0100",
          email,
        });

        // New never replaces a driver who has the code.
        const again = yield* rpc
          .saveDriver({ code, name: "ZZ Someone else", create: true })
          .pipe(Effect.flip);
        expect(again._tag).toBe("AlreadyExists");
        expect((yield* rpc.listDrivers({})).find((d) => d.code === code)?.name).toBe(
          "ZZ Driver Two",
        );

        const truckCode = zz("T");
        const truck = yield* rpc.saveTruck({
          code: truckCode,
          name: "ZZ 24 ft straight truck",
          floorSpots: 12,
          maxWeightLb: 10000,
          usualDriverCode: code,
        });
        expect(truck).toMatchObject({
          floorSpots: 12,
          maxWeightLb: 10000,
          usualDriverCode: code,
          usualDriverName: "ZZ Driver Two",
          active: true,
        });
        expect((yield* rpc.listTrucks({})).map((t) => t.code)).toContain(truckCode);
        const second = { code: truckCode, name: "ZZ Van", floorSpots: 3, maxWeightLb: 300 };
        expect((yield* rpc.saveTruck({ ...second, create: true }).pipe(Effect.flip))._tag).toBe(
          "AlreadyExists",
        );
        expect((yield* rpc.listTrucks({})).find((t) => t.code === truckCode)?.maxWeightLb).toBe(
          10000,
        );

        // The usual driver of an active truck stays active until the truck has another.
        const busy = yield* rpc.setDriverActive({ code, active: false }).pipe(Effect.flip);
        expect(busy._tag).toBe("InvalidState");
        yield* rpc.saveTruck({ ...truck, usualDriverCode: null, notes: "ZZ" });
        expect((yield* rpc.setDriverActive({ code, active: false })).active).toBe(false);
        expect((yield* rpc.listDrivers({})).map((d) => d.code)).not.toContain(code);
        expect((yield* rpc.listDrivers({ includeInactive: true })).map((d) => d.code)).toContain(
          code,
        );
        const inactive = yield* rpc
          .saveTruck({ ...truck, usualDriverCode: code })
          .pipe(Effect.flip);
        expect(inactive._tag).toBe("ValidationFailed");

        expect((yield* rpc.setTruckActive({ code: truckCode, active: false })).active).toBe(false);
        expect((yield* rpc.listTrucks({})).map((t) => t.code)).not.toContain(truckCode);
        expect(
          (yield* rpc.setTruckActive({ code: zz("NONE"), active: true }).pipe(Effect.flip))._tag,
        ).toBe("NotFound");

        const refused = yield* rpc
          .saveTruck({ code: zz("T"), name: "ZZ", floorSpots: 4, maxWeightLb: 1 })
          .pipe(asRoles(["production"]), Effect.flip);
        expect(refused).toMatchObject({ _tag: "Forbidden", permission: "setup.edit" });
        // Despatch staff read the lists to plan trips.
        yield* rpc.listTrucks({}).pipe(asRoles(["purchasing"]));
      }),
    );

    it.effect("keeps the trip timings and the plant's location", () =>
      Effect.gen(function* () {
        const rpc = yield* client;
        const before = yield* rpc.getTransportSettings();
        const saved = yield* rpc.updateTransportSettings({
          plantLocation: { lat: 49.05, lng: -122.38 },
          departAt: "06:45",
          averageKmh: 55,
          roadFactor: 1.4,
          stopMinutes: 15,
          reloadMinutes: 25,
          dayEndsAt: "16:30",
        });
        expect(saved).toEqual({
          plantLocation: { lat: 49.05, lng: -122.38 },
          departAt: "06:45",
          averageKmh: 55,
          roadFactor: 1.4,
          stopMinutes: 15,
          reloadMinutes: 25,
          dayEndsAt: "16:30",
        });
        yield* rpc.updateTransportSettings(before);
        expect(yield* rpc.getTransportSettings()).toEqual(before);
      }),
    );

    it.effect("keeps where a customer and its delivery addresses are on the map", () =>
      Effect.gen(function* () {
        const customers = yield* RpcTest.makeClient(CustomerRpcs);
        const code = yield* fixtures.customer(zz("C"));
        expect((yield* customers.getCustomer({ code: code as never })).location).toBeNull();
        const located = yield* customers.updateCustomer({
          code: code as never,
          location: { lat: 49.1, lng: -122.6 },
        });
        expect(located.location).toEqual({ lat: 49.1, lng: -122.6 });
        const site = yield* customers.createDeliveryAddress({
          customerCode: code as never,
          name: "ZZ Site",
          location: { lat: 49.2, lng: -122.9 },
        });
        expect(site.location).toEqual({ lat: 49.2, lng: -122.9 });
        const cleared = yield* customers.updateDeliveryAddress({ id: site.id, location: null });
        expect(cleared.location).toBeNull();
      }),
    );

    it.effect("leaves the place on the map behind when an address moves", () =>
      Effect.gen(function* () {
        const customers = yield* RpcTest.makeClient(CustomerRpcs);
        const suppliers = yield* RpcTest.makeClient(SupplierRpcs);
        const old = { lat: 49.1, lng: -122.6 };
        const now = { lat: 49.9, lng: -119.5 };
        const code = (yield* fixtures.customer(zz("C"))) as never;
        const supplierCode = yield* fixtures.supplier();
        const from = { addressLines: ["1 ZZ Road"], city: "Testville", location: old };
        const site = yield* customers.createDeliveryAddress({ customerCode: code, ...from });
        const yard = yield* suppliers.createSupplierAddress({ supplierCode, ...from });
        const saves = [
          (change: object) => customers.updateCustomer({ code, ...change }),
          (change: object) => customers.updateDeliveryAddress({ id: site.id, ...change }),
          (change: object) => suppliers.updateSupplier({ code: supplierCode, ...change }),
          (change: object) => suppliers.updateSupplierAddress({ id: yard.id, ...change }),
        ];
        for (const save of saves) {
          yield* save(from);
          // A phone number, or the same address tidied up, leaves it where it is.
          expect((yield* save({ phone: "555-0100" })).location).toEqual(old);
          expect((yield* save({ addressLines: ["1 ZZ ROAD."] })).location).toEqual(old);
          expect((yield* save({ city: "Othertown" })).location).toBeNull();
          expect((yield* save({ city: "Thirdtown", location: now })).location).toEqual(now);
        }
      }),
    );
  },
);
