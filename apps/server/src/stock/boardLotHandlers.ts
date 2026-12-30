import {
  BoardLot,
  BoardLotRpcs,
  BoardTrace,
  CurrentUser,
  InvalidState,
  JobTrim,
  TrimMove,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BoardLotRepo } from "./BoardLotRepo.ts";
import { eachOf, withCosts } from "./redact.ts";

const blankLot = (lot: BoardLot) => new BoardLot({ ...lot, unitCost: null });
const blankMove = (move: TrimMove) => new TrimMove({ ...move, writeOffValue: null });
const blankTrace = (trace: BoardTrace) =>
  new BoardTrace({
    ...trace,
    inStock: trace.inStock.map(blankLot),
    movedToTrim: trace.movedToTrim.map(blankMove),
  });
const blankJobTrim = (trim: JobTrim) =>
  new JobTrim({ ...trim, movedToTrim: trim.movedToTrim.map(blankMove) });

/** Board by the sheet, PO tracing and trim. Costs are blanked without `costs.view`. */
export const BoardLotHandlers = BoardLotRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* BoardLotRepo;
    return {
      listBoardLots: (input) => repo.lots(input).pipe(withCosts(eachOf(blankLot))),
      traceBoardPo: ({ poRef }) => repo.trace(poRef).pipe(withCosts(blankTrace)),
      getTrimSettings: () => repo.settings,
      setTrimSettings: (input) => repo.setSettings(input),
      moveToTrim: (input) =>
        Effect.gen(function* () {
          // Stock board moved to trim is written off: that is a stock adjustment.
          if (input.source === "stock" && !(yield* CurrentUser).can("stock.adjust")) {
            return yield* new InvalidState({
              entity: "Part",
              key: String(input.fromPartId ?? ""),
              message:
                "Moving stock board to trim writes it off: it needs the permission to adjust stock",
            });
          }
          return yield* repo.moveToTrim(input);
        }).pipe(withCosts(blankMove)),
      addTrimLot: (input) => repo.addTrim(input).pipe(withCosts(blankMove)),
      moveTrimToRack: ({ partId, poRef }) => repo.toRack(partId, poRef),
      listTrimMoves: ({ woNo }) => repo.moves(woNo).pipe(withCosts(eachOf(blankMove))),
      getJobTrim: ({ woNo }) => repo.jobTrim(woNo).pipe(withCosts(blankJobTrim)),
      markRackTrim: (input) => repo.markRackTrim(input).pipe(withCosts(blankJobTrim)),
      unmarkRackTrim: ({ id }) => repo.unmarkRackTrim(id).pipe(withCosts(blankJobTrim)),
    };
  }),
).pipe(Layer.provide(BoardLotRepo.layer));
