import { SheetRequestRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FloorRepo } from "./FloorRepo.ts";
import { SheetRequests } from "./SheetRequests.ts";

/** Sheet requests and the Forklift screen (domain SheetRequest.ts). */
export const SheetRequestHandlers = SheetRequestRpcs.toLayer(
  Effect.gen(function* () {
    const service = yield* SheetRequests;
    return {
      machineSheetRequests: ({ machineCode }) => service.forMachine(machineCode),
      requestSheets: (input) => service.request(input),
      cancelSheetRequest: ({ requestId }) => service.cancel(requestId),
      forkliftBoard: () => service.board,
      takeSheetRequest: ({ requestId }) => service.take(requestId),
      deliverSheetRequest: ({ requestId }) => service.deliver(requestId),
      sheetRequestMachines: () => service.machines,
      setSheetRequestsOn: ({ machineCode, on }) => service.setOn(machineCode, on),
    };
  }),
).pipe(Layer.provide(SheetRequests.layer), Layer.provide(FloorRepo.layer));
