import { FloorRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProductionLive } from "../production/handlers.ts";
import { FloorNotices } from "./FloorNotices.ts";
import { FloorRepo } from "./FloorRepo.ts";
import { ItemRunNotes } from "./ItemRunNotes.ts";
import { OperatorAccounts } from "./OperatorAccounts.ts";
import { TimerService } from "./TimerService.ts";

/** Shop-floor services; require a `SqlClient` and the shared services. */
export const FloorLive = TimerService.layer.pipe(
  Layer.provideMerge(FloorNotices.layer),
  Layer.provideMerge(Layer.mergeAll(FloorRepo.layer, OperatorAccounts.layer, ItemRunNotes.layer)),
  Layer.provide(ProductionLive),
);

export const FloorHandlers = FloorRpcs.toLayer(
  Effect.gen(function* () {
    const floor = yield* FloorRepo;
    const timers = yield* TimerService;
    const accounts = yield* OperatorAccounts;
    const notices = yield* FloorNotices;
    const notes = yield* ItemRunNotes;
    return {
      floorOperator: () => accounts.mine,
      linkMyOperator: ({ operatorCode }) => accounts.linkMine(operatorCode),
      listOperatorAccounts: () => accounts.list,
      setOperatorAccount: ({ operatorCode, email }) => accounts.set(operatorCode, email),
      floorMachine: ({ machineCode }) => floor.machine(machineCode),
      floorJob: ({ machineCode, woNo }) => floor.job(machineCode, woNo),
      runningTimers: () => floor.running,
      floorNotices: () => notices.list,
      sendFloorNotice: ({ message, machineCodes }) => notices.send(message, machineCodes),
      withdrawFloorNotice: ({ noticeId }) => notices.withdraw(noticeId),
      closeFloorNotice: (input) => notices.close(input),
      startTimer: (input) => timers.start(input),
      stopTimer: (input) => timers.stop(input),
      updateTimer: (input) => timers.update(input),
      discardTimer: ({ timerId }) => timers.discard(timerId),
      setTimerHelpers: (input) => timers.setHelpers(input),
      pauseTimer: (input) => timers.pause(input),
      resumeTimer: ({ timerId }) => timers.resume(timerId),
      holdTimer: (input) => timers.hold(input),
      reorderFloorJobs: ({ machineCode, operationIds }) => floor.reorder(machineCode, operationIds),
      itemRunNotes: ({ specNo }) => notes.list(specNo),
      addItemRunNote: (input) => notes.add(input),
      updateItemRunNote: ({ id, note }) => notes.update(id, note),
      deleteItemRunNote: ({ id }) => notes.remove(id),
    };
  }),
).pipe(Layer.provide(FloorLive));
