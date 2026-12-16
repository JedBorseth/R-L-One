import { FloorRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProductionLive } from "../production/handlers.ts";
import { FloorRepo } from "./FloorRepo.ts";
import { OperatorAccounts } from "./OperatorAccounts.ts";
import { TimerService } from "./TimerService.ts";

/** Shop-floor services; require a `SqlClient` and the shared services. */
export const FloorLive = TimerService.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(FloorRepo.layer, OperatorAccounts.layer)),
  Layer.provide(ProductionLive),
);

export const FloorHandlers = FloorRpcs.toLayer(
  Effect.gen(function* () {
    const floor = yield* FloorRepo;
    const timers = yield* TimerService;
    const accounts = yield* OperatorAccounts;
    return {
      floorOperator: () => accounts.mine,
      linkMyOperator: ({ operatorCode }) => accounts.linkMine(operatorCode),
      listOperatorAccounts: () => accounts.list,
      setOperatorAccount: ({ operatorCode, email }) => accounts.set(operatorCode, email),
      floorMachine: ({ machineCode }) => floor.machine(machineCode),
      floorJob: ({ machineCode, woNo }) => floor.job(machineCode, woNo),
      runningTimers: () => floor.running,
      startTimer: (input) => timers.start(input),
      stopTimer: (input) => timers.stop(input),
      updateTimer: (input) => timers.update(input),
      discardTimer: ({ timerId }) => timers.discard(timerId),
      pauseTimer: (input) => timers.pause(input),
      resumeTimer: ({ timerId }) => timers.resume(timerId),
      holdTimer: (input) => timers.hold(input),
    };
  }),
).pipe(Layer.provide(FloorLive));
