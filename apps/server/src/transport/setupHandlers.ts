import { TransportSetupRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TransportSetupRepo } from "./TransportSetupRepo.ts";

export const TransportSetupHandlers = TransportSetupRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* TransportSetupRepo;
    return {
      listDrivers: (input) => repo.listDrivers(input.includeInactive === true),
      saveDriver: (input) => repo.saveDriver(input),
      setDriverActive: ({ code, active }) => repo.setDriverActive(code, active),
      listTrucks: (input) => repo.listTrucks(input.includeInactive === true),
      saveTruck: (input) => repo.saveTruck(input),
      setTruckActive: ({ code, active }) => repo.setTruckActive(code, active),
      getTransportSettings: () => repo.settings,
      updateTransportSettings: (input) => repo.updateSettings(input),
    };
  }),
).pipe(Layer.provide(TransportSetupRepo.layer));
