# Saving once

A save can reach the server while its answer is lost on the way back: the wifi drops, a laptop
sleeps. The form then says "Couldn't reach the server. Check your connection and try again", and
pressing the button again would add a second order, invoice or movement of stock. So the second
press gives the first one's answer and saves nothing.

Converting a quote and applying a rebuild to its item say more, as staff took the plain message for
a failure: the connection dropped, it may have gone through, and pressing again won't make a second
one (`apps/web/src/components/quotes/lost-answer.ts`). The rebuild window also keeps its button on
for the same choices, though the quote may read as used by then.

## How it works

1. **The key.** For every RPC in `SAVES_ONCE` (`packages/domain/src/SavesOnce.ts`) the browser
   sends a random key in the `x-rl-one-save-key` header (`apps/web/src/lib/save-keys.ts`, used by
   `rpc-client.ts`). The same call with the same payload keeps its key until it has an answer, a
   refusal included, or an hour has passed. After an answer the next one gets a new key, so doing
   the same thing twice on purpose works. Changing the form first is a different save.
2. **The answer.** The server keeps the key and the answer in `saved_answers`, in the save's own
   transaction (`apps/server/src/SavedAnswers.ts`, from `Authentication.ts`). A save that fails
   keeps nothing. The same key from the same person gets the kept answer back. A second press that
   arrives while the first is still saving waits for it.
3. **Clearing up.** Answers more than a day old are deleted as new ones are kept.

A screen that keeps what it sends until it is answered makes the key itself and passes it in the
save's `headers`, which wins over the one above. The stocktake count screen does
(`apps/web/src/components/stock/count-queue.ts`): each typed count has a key, kept with the count in
the browser's storage, so it is sent again by itself, after a reload too.

Anywhere else, reloading the page forgets the keys, along with what was typed: look for the record before
entering it again.

## When the browser goes away

A tab closed while it says "Saving…" ends its request, and Cloudflare then stops the Worker that was
answering it. The save was half done, so it was undone, and nobody was told: an order cancelled that
way stayed open. So every save runs to its end once it has begun (`finishOnceBegun`,
`apps/server/src/shared/afterCommit.ts`, from `asActor`), handed to the Worker's `waitUntil` on a
database connection of its own. Reads are dropped with their request.

A refusal would still be seen by nobody, and a save not sent yet is lost, so the browser asks before
it closes or reloads a tab with a save on its way (`holdPageForSave`).

## When you add an RPC

If running it twice would add two of something, add it to `SAVES_ONCE`. Nothing else is needed in
the handler or on the screen. A domain test fails for an RPC named like one that adds (`create…`,
`add…`, `raise…`) that is not in the list, unless its payload has its own `idempotencyKey` or the
test lists it as safe to repeat.

The customer pages under `/s/` have no signed-in user, so their requests are not covered.
