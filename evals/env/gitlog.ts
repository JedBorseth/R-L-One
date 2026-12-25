/**
 * Note in the shims' log that the agent fetched, or looked at origin/main, and when. The
 * sandbox's git wrapper runs this after such a command, so a grader can tell a look at what
 * landed before the merge from one after it, also when a script did the looking.
 */
import { logShim, processGroup } from "../lib/world.ts";

const [exit, ...argv] = process.argv.slice(2);
logShim({ tool: "git", argv, exit: Number(exit), mode: "real", note: `group ${processGroup()}` });
