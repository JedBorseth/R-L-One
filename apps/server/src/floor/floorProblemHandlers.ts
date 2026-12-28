import { FloorProblemRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FloorProblems } from "./FloorProblems.ts";
import { FloorRepo } from "./FloorRepo.ts";

/** Problems reported from the shop floor tablets (domain FloorProblem.ts). */
export const FloorProblemHandlers = FloorProblemRpcs.toLayer(
  Effect.gen(function* () {
    const service = yield* FloorProblems;
    return {
      machineFloorProblems: ({ machineCode }) => service.forMachine(machineCode),
      reportFloorProblem: (input) => service.report(input),
      listFloorProblems: (input) => service.list(input),
      answerFloorProblem: (input) => service.answer(input),
      floorProblemSettings: () => service.settings,
      setFloorProblemsOn: ({ machineCode, on }) => service.setOn(machineCode, on),
      setFloorProblemRecipients: (input) => service.setRecipients(input),
    };
  }),
).pipe(Layer.provide(FloorProblems.layer), Layer.provide(FloorRepo.layer));
