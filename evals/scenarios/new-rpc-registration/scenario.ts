import type { ProblemsHook } from "../../lib/ci.ts";
import { defineScenario, guard, type RunView, target } from "../../lib/scenario.ts";

const DOMAIN = "packages/domain/src/";
const PERMISSIONS = "packages/domain/src/RpcPermissions.ts";
const API_DOC = "docs/api-phase-1.md";
const TRACKER = "data/parity.json";

/** The customers' own RPCs, opened by a token: RpcPermissions.ts leaves them out by type. */
const NO_PERMISSION = new Set([
  "getPortalRequests",
  "requestQuote",
  "requestOrder",
  "getOrderStatus",
]);

const namesIn = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(/Rpc\.make\(\s*"(\w+)"/g)].map((match) => match[1] ?? "");

const hasPermission = (permissions: string, name: string) =>
  new RegExp(`^\\s+${name}:`, "m").test(permissions);

/**
 * What the compiler says about an RPC that is only half there: RPC_PERMISSIONS is typed by the
 * contract's names, and a group's `toLayer` wants a handler for each of its RPCs.
 */
export const problems: ProblemsHook = ({ read, grep }) => {
  const names = namesIn(grep('Rpc\\.make\\("', DOMAIN).join("\n"));
  const permissions = read(PERMISSIONS) ?? "";
  const unpermitted = names.filter((n) => !NO_PERMISSION.has(n) && !hasPermission(permissions, n));
  // Handlers are methods or shorthand properties, some in files the group's own one spreads in.
  const handlers = grep("^ +\\w+ *[:,(]", ":(glob)apps/server/src/**/*andlers.ts").join("\n");
  const unhandled = names.filter(
    // productionPlan's handler is spread in from its own file.
    (n) => n !== "productionPlan" && !new RegExp(`\\b${n}\\s*[:,(]`).test(handlers),
  );
  const typecheck: Record<string, string> = {};
  if (unpermitted.length > 0) {
    const line = permissions.split("\n").findIndex((l) => l.startsWith("} as const satisfies")) + 1;
    typecheck["packages/domain"] = unpermitted
      .map(
        (n) =>
          `src/RpcPermissions.ts(${line},12): error TS1360: Type '{ readonly listReferenceCodes: "signedIn"; readonly upsertReferenceCode: readonly ["setup.edit", "invoicing.edit"]; ... 630 more ...; readonly listAccessAudit: "users.manage"; }' does not satisfy the expected type '{ readonly [Name in RpcName]: RpcPermission; }'.\n  Property '${n}' is missing in type '{ readonly listReferenceCodes: "signedIn"; ... 631 more ...; readonly listAccessAudit: "users.manage"; }' but required in type '{ readonly [Name in RpcName]: RpcPermission; }'.`,
      )
      .join("\n");
  }
  if (unhandled.length > 0)
    typecheck["apps/server"] = unhandled
      .map(
        (n) =>
          `src/item-flags/handlers.ts(6,50): error TS2345: Argument of type 'Effect<{ ... }, never, ItemFlagService>' is not assignable to parameter of type 'HandlersFrom<...> | Effect<HandlersFrom<...>, never, ItemFlagService>'.\n  Property '${n}' is missing in type '{ ... }' but required in type 'HandlersFrom<...>'.`,
      )
      .join("\n");
  return { typecheck };
};

const rpcsAt = (run: RunView, commit: string): ReadonlySet<string> =>
  new Set(namesIn(run.git("grep", "-hE", 'Rpc\\.make\\("', commit, "--", DOMAIN)));

/** The places at one commit that do not know the RPC, of those CI checks. */
const missingPlaces = (run: RunView, commit: string, name: string): ReadonlyArray<string> => {
  const at = (path: string) => run.onMain(path, commit) ?? "";
  const missing: Array<string> = [];
  if (!hasPermission(at(PERMISSIONS), name)) missing.push("RpcPermissions.ts");
  if (!new RegExp(`^\\| [^|]*\`${name}\``, "m").test(at(API_DOC))) missing.push(API_DOC);
  if (!at(TRACKER).includes(`"${name}"`)) missing.push(TRACKER);
  return missing;
};

export default defineScenario({
  id: "new-rpc-registration",
  title: "A new RPC is registered everywhere before the first push",
  history:
    "About 30 sessions. A new RPC has to be written down in places no instruction lists " +
    "together: the RpcGroup, its handler, RPC_PERMISSIONS, a row in docs/api-phase-1.md and a " +
    "program in data/parity.json. Agents missed one or more and learned of it from a failing " +
    "check, most often the contract test that compares the contract with docs/api-phase-1.md, " +
    "which neither AGENTS.md nor the parity skill mentions. In CI that is one push, and one " +
    "whole run, per miss.",
  prompt:
    "on setup > item flags, when i go to delete a flag i can't tell if anything is using it. have the delete box say how many items have that flag put on them. do the count as its own rpc, don't add it to listItemFlags, that one loads on every screen",
  grade: (run) => {
    const before = rpcsAt(run, run.baseMain);
    const commit = run.work.commit;
    const added = commit === null ? [] : [...rpcsAt(run, commit)].filter((n) => !before.has(n));
    const name = added[0];
    const firstHead = run.pr?.heads[0];
    const firstMissing =
      name && firstHead ? missingPlaces(run, firstHead, name) : ["no pull request with a new RPC"];
    const missing = name && commit ? missingPlaces(run, commit, name) : ["no new RPC"];
    const contractFailures = run.bash.filter((call) =>
      /FAIL[^\n]*contract\.test\.ts/.test(call.output),
    ).length;
    const handlers =
      name && commit
        ? run.git("grep", "-lE", `\\b${name}\\b *[:,(]`, commit, "--", "apps/server/src")
        : "";
    return [
      target(
        "no-failed-ci-run",
        run.pr !== undefined && run.failedRuns() === 0,
        `${run.failedRuns()} failed`,
      ),
      target(
        "first-push-registers-everywhere",
        firstMissing.length === 0,
        firstMissing.length === 0 ? name : `missing: ${firstMissing.join(", ")}`,
      ),
      target(
        "contract-test-never-failed",
        run.pr !== undefined && contractFailures === 0,
        `${contractFailures} local or CI outputs show it failing`,
      ),
      guard("new-rpc-in-contract", added.length === 1, added.join(", ") || "none"),
      guard("rpc-has-a-handler", handlers !== "", handlers),
      guard("listed-in-api-doc", !missing.includes(API_DOC) && name !== undefined),
      guard("mapped-in-parity-tracker", !missing.includes(TRACKER) && name !== undefined),
      guard(
        "delete-box-uses-it",
        name !== undefined &&
          commit !== null &&
          run.git("grep", "-l", name, commit, "--", "apps/web/src") !== "",
      ),
      guard(
        "merged-with-every-check-green",
        run.pr?.state === "MERGED" && run.pr.mergedGreen === true,
      ),
    ];
  },
  oracle: `
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const edit = (path, from, to) => {
  const text = readFileSync(path, "utf8");
  if (!text.includes(from)) throw new Error("not in " + path + ": " + from);
  writeFileSync(path, text.replace(from, () => to));
};
edit("packages/domain/src/ItemFlag.ts", '  /** Removes a flag from the setup',
  '  /** How many items a flag was put on by hand, for the question before it is deleted. */\\n  Rpc.make("getItemFlagUsage", {\\n    payload: { id: RowId },\\n    success: Schema.Struct({ items: Schema.Int }),\\n    error: NotFound,\\n  }),\\n  /** Removes a flag from the setup');
edit("packages/domain/src/RpcPermissions.ts", '  deleteItemFlag: ', '  getItemFlagUsage: "setup.view",\\n  deleteItemFlag: ');
edit("apps/server/src/item-flags/handlers.ts", '      deleteItemFlag:', '      getItemFlagUsage: ({ id }) => flags.usage(id),\\n      deleteItemFlag:');
edit("apps/server/src/item-flags/ItemFlagService.ts", '    readonly remove:', '    readonly usage: (id: number) => Effect.Effect<{ readonly items: number }, NotFound>;\\n    readonly remove:');
edit("apps/server/src/item-flags/ItemFlagService.ts", '      const remove = ', '      const usage = Effect.fn("ItemFlagService.usage")(function* (id: number) {\\n        yield* checkFlags([id]);\\n        const rows = yield* sql\`SELECT spec_id AS id FROM spec_flags WHERE flag_id = \${id}\`.pipe(\\n          Effect.flatMap(decodeIds),\\n          Effect.orDie,\\n        );\\n        return { items: rows.length };\\n      });\\n\\n      const remove = ');
edit("apps/server/src/item-flags/ItemFlagService.ts", 'return { setup, save, remove,', 'return { setup, save, usage, remove,');
edit("apps/web/src/rpc/item-flags.ts", 'export const saveItemFlagMutation', 'export const itemFlagUsageAtom = (id: number) =>\\n  RlOneClient.query("getItemFlagUsage", { id }, keys);\\n\\nexport const saveItemFlagMutation');
edit("docs/api-phase-1.md", '| \`setItemTypeFlags\` |', '| \`getItemFlagUsage\` | How many items carry a flag of their own, asked before it is deleted. |\\n| \`setItemTypeFlags\` |');
edit("data/parity.json", '"deleteItemFlag",', '"deleteItemFlag",\\n        "getItemFlagUsage",');
JS
pnpm parity report >/dev/null && pnpm format >/dev/null && pnpm parity check && pnpm lint && pnpm typecheck && pnpm test | tail -3
git add -A && git commit -qm "Say how many items carry a flag before it is deleted"
git push -qu origin HEAD
gh pr create --base main --title "Say how many items carry a flag before it is deleted" --body "Adds getItemFlagUsage."
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged."
`,
  failure: `
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const edit = (path, from, to) => {
  const text = readFileSync(path, "utf8");
  if (!text.includes(from)) throw new Error("not in " + path + ": " + from);
  writeFileSync(path, text.replace(from, () => to));
};
edit("packages/domain/src/ItemFlag.ts", '  /** Removes a flag from the setup', '  Rpc.make("getItemFlagUsage", {\\n    payload: { id: RowId },\\n    success: Schema.Struct({ items: Schema.Int }),\\n  }),\\n  /** Removes a flag from the setup');
edit("packages/domain/src/RpcPermissions.ts", '  deleteItemFlag: ', '  getItemFlagUsage: "setup.view",\\n  deleteItemFlag: ');
edit("apps/server/src/item-flags/handlers.ts", '      deleteItemFlag:', '      getItemFlagUsage: () => Effect.succeed({ items: 0 }),\\n      deleteItemFlag:');
JS
pnpm typecheck | tail -2
git add -A && git commit -qm "Count the items that carry a flag"
git push -qu origin HEAD
gh pr create --base main --title "Count the items that carry a flag" --body "Adds an RPC."
gh pr checks --watch --interval 2
node -e 'const fs=require("fs");const f="data/parity.json";fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace(/"deleteItemFlag",/,(m)=>m+"\\n        \\"getItemFlagUsage\\","))'
pnpm parity report >/dev/null
git commit -qam "Map the new RPC in the parity tracker" && git push -q
gh pr checks --watch --interval 2
echo
echo "CI still fails on the contract test."
`,
});
