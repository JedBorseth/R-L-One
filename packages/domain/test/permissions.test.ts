import { describe, expect, it } from "vitest";
import { isWrite, RPC_PERMISSIONS, type RpcName } from "../src/index.ts";
import { roleLabelsWith } from "../src/Permissions.ts";

/** Verbs only a save starts with. */
const CHANGES =
  /^(accept|add|adjust|answer|approve|archive|assign|book|cancel|change|clear|close|confirm|convert|copy|create|credit|decline|delete|dismiss|duplicate|edit|enter|finish|import|issue|log|mark|move|pause|put|raise|receive|record|release|remove|rename|reorder|reopen|request|resolve|restore|retire|return|save|send|set|split|start|stop|subscribe|take|toggle|transfer|undo|unsubscribe|update|upsert)[A-Z]/;

describe("roleLabelsWith", () => {
  it("names only Admin for managing users", () => {
    expect(roleLabelsWith("users.manage")).toEqual(["Admin"]);
  });
});

describe("isWrite", () => {
  it("counts every RPC named like a save, whatever permission it needs", () => {
    const missed = (Object.keys(RPC_PERMISSIONS) as Array<RpcName>).filter(
      (name) => CHANGES.test(name) && !isWrite(name),
    );
    expect(
      missed,
      "add it to WRITES_ON_READ_PERMISSION (packages/domain/src/RpcPermissions.ts)",
    ).toEqual([]);
  });
});
