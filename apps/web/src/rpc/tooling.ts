import type { ListToolingQuery } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/**
 * The die and printing plate register. Every query registers `toolingKey` and every mutation
 * passes it, so the list refreshes after an add, edit or retire.
 */
export const toolingKey = "tooling";

export const toolingListAtom = (query: ListToolingQuery) =>
  RlOneClient.query("listTooling", query, { reactivityKeys: [toolingKey] });

export const createToolingAtom = RlOneClient.mutation("createTooling");
export const updateToolingAtom = RlOneClient.mutation("updateTooling");
export const retireToolingAtom = RlOneClient.mutation("retireTooling");
