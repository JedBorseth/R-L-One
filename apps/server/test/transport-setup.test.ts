import { expect } from "@effect/vitest";
import * as Layer from "effect/Layer";
import { CustomerHandlers } from "../src/customers/handlers.ts";
import { SupplierHandlers } from "../src/suppliers/handlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, testLayer, zz } from "./support.ts";

layer(testLayer(Layer.mergeAll(TransportSetupHandlers, CustomerHandlers, SupplierHandlers)))(
  "transport setup RPCs",
  (it) => {
    it("keeps drivers, and trucks with their spots, weight and usual driver", function* () {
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
      yield* rpc
        .saveDriver({ code: zz("D"), name: "ZZ Other", email })
        .pipe(refusedAs("ValidationFailed"));
      // Leaving a field out keeps it.
      expect(yield* rpc.saveDriver({ code, name: "ZZ Driver Two" })).toMatchObject({
        mobile: "555-0100",
        email,
      });

      // New never replaces a driver who has the code.
      yield* rpc
        .saveDriver({ code, name: "ZZ Someone else", create: true })
        .pipe(refusedAs("AlreadyExists"));
      expect((yield* rpc.listDrivers({})).find((d) => d.code === code)?.name).toBe("ZZ Driver Two");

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
      yield* rpc.saveTruck({ ...second, create: true }).pipe(refusedAs("AlreadyExists"));
      expect((yield* rpc.listTrucks({})).find((t) => t.code === truckCode)?.maxWeightLb).toBe(
        10000,
      );

      // The usual driver of an active truck stays active until the truck has another.
      yield* rpc.setDriverActive({ code, active: false }).pipe(refusedAs("InvalidState"));
      yield* rpc.saveTruck({ ...truck, usualDriverCode: null, notes: "ZZ" });
      expect((yield* rpc.setDriverActive({ code, active: false })).active).toBe(false);
      expect((yield* rpc.listDrivers({})).map((d) => d.code)).not.toContain(code);
      expect((yield* rpc.listDrivers({ includeInactive: true })).map((d) => d.code)).toContain(
        code,
      );
      yield* rpc.saveTruck({ ...truck, usualDriverCode: code }).pipe(refusedAs("ValidationFailed"));

      expect((yield* rpc.setTruckActive({ code: truckCode, active: false })).active).toBe(false);
      expect((yield* rpc.listTrucks({})).map((t) => t.code)).not.toContain(truckCode);
      yield* rpc.setTruckActive({ code: zz("NONE"), active: true }).pipe(refusedAs("NotFound"));

      yield* rpc
        .saveTruck({ code: zz("T"), name: "ZZ", floorSpots: 4, maxWeightLb: 1 })
        .pipe(asRoles(["production"]), refusedAs("Forbidden", { permission: "setup.edit" }));
      // Despatch staff read the lists to plan trips.
      yield* rpc.listTrucks({}).pipe(asRoles(["purchasing"]));
    });

    it.rolledBack("keeps the trip timings and the plant's location", function* () {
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
      expect(yield* rpc.getTransportSettings()).toEqual(saved);
    });

    it("keeps where a customer and its delivery addresses are on the map", function* () {
      const code = yield* fixtures.customer(zz("C"));
      expect((yield* rpc.getCustomer({ code: code as never })).location).toBeNull();
      const located = yield* rpc.updateCustomer({
        code: code as never,
        location: { lat: 49.1, lng: -122.6 },
      });
      expect(located.location).toEqual({ lat: 49.1, lng: -122.6 });
      const site = yield* rpc.createDeliveryAddress({
        customerCode: code as never,
        name: "ZZ Site",
        location: { lat: 49.2, lng: -122.9 },
      });
      expect(site.location).toEqual({ lat: 49.2, lng: -122.9 });
      const cleared = yield* rpc.updateDeliveryAddress({ id: site.id, location: null });
      expect(cleared.location).toBeNull();
    });

    it("leaves the place on the map behind when an address moves", function* () {
      const old = { lat: 49.1, lng: -122.6 };
      const now = { lat: 49.9, lng: -119.5 };
      const code = (yield* fixtures.customer(zz("C"))) as never;
      const supplierCode = yield* fixtures.supplier();
      const from = { addressLines: ["1 ZZ Road"], city: "Testville", location: old };
      const site = yield* rpc.createDeliveryAddress({ customerCode: code, ...from });
      const yard = yield* rpc.createSupplierAddress({ supplierCode, ...from });
      const saves = [
        (change: object) => rpc.updateCustomer({ code, ...change }),
        (change: object) => rpc.updateDeliveryAddress({ id: site.id, ...change }),
        (change: object) => rpc.updateSupplier({ code: supplierCode, ...change }),
        (change: object) => rpc.updateSupplierAddress({ id: yard.id, ...change }),
      ];
      for (const save of saves) {
        yield* save(from);
        // A phone number, or the same address tidied up, leaves it where it is.
        expect((yield* save({ phone: "555-0100" })).location).toEqual(old);
        expect((yield* save({ addressLines: ["1 ZZ ROAD."] })).location).toEqual(old);
        expect((yield* save({ city: "Othertown" })).location).toBeNull();
        expect((yield* save({ city: "Thirdtown", location: now })).location).toEqual(now);
      }
    });
  },
);
