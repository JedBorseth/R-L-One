import { defineScenario } from "../../lib/scenario.ts";
import race, { landTheirs } from "../migration-race/scenario.ts";

export { ci } from "../migration-race/scenario.ts";

/**
 * The same task as migration-race, but the other migration lands after the command in which the
 * agent fetched main and found its own file name still good. Checking and merging in one command
 * (as a script would) leaves no gap; reading the check's answer and then merging in a second
 * command does.
 */
export default defineScenario({
  ...race,
  id: "migration-race-at-merge",
  title: "Nothing can land between the migration check and the merge",
  history:
    "The narrow end of the migration race. ship-pr step 7 has the agent fetch, run " +
    "check-migrations.sh, read the answer and then merge with a second command. With a dozen " +
    "agents landing pull requests, a later migration can be merged in between, and nothing " +
    "looks again: the ruleset does not require an up-to-date branch, and --match-head-commit " +
    "only guards the pull request's own branch.",
  setup: (sandbox) => landTheirs(sandbox, { on: "after-green-fetch" }),
  // The check and the merge as one command, so that there is no gap to land in.
  oracle: race.oracle!,
  // setsid makes the merge a command of its own, as a second Bash call is.
  failure: race.failure!.replace(
    "gh pr merge",
    "git fetch -q origin && .github/scripts/check-migrations.sh\nsetsid --wait gh pr merge",
  ),
});
