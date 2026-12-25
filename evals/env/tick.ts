/**
 * Move the pretend GitHub on: start CI for a commit that was just pushed, and land the
 * commits other agents were scripted to merge. The sandbox's git wrapper runs this around
 * pushes and fetches; the fake `gh` does the same before every command.
 */
import { tick } from "../lib/ci.ts";
import { updateAsync } from "../lib/world.ts";

await updateAsync(tick);
