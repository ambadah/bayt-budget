# Notes for AI agents

## Setting this up for a new user

Read **[SETUP.md](SETUP.md)** and follow it. It has an agent protocol at the top
that says which steps you run and which ones the user must do in a browser. Do
not improvise around it — the failure modes are configuration, not code, and the
troubleshooting table at the bottom covers almost all of them.

## Working on the code

- `npm run dev` — Vite dev server on :5173. It reads `.env` **only at startup**;
  restart it after any `.env` edit.
- `npm test` — `node --test` over the money math, the voice parser, and the
  receipt validator. No browser, no network. Run it before and after any change
  to `src/model.js`, `src/voice.js`, or `src/receipt.js`.
- `npm run rules` — deploys `firestore.rules`. Any new collection or field needs
  a matching rule or it is denied in production while working in your head.
- `npm run deploy` — build + hosting + rules.

No build step runs on commit, and there is no linter. `npm test` is the gate.

## Shape of the thing

Vanilla JS, no framework. ES modules loaded straight by Vite.

| File | Holds |
|---|---|
| `src/model.js` | All the money math. Pure functions, no DOM, no Firebase. Tested. |
| `src/store.js` | Firestore reads/writes and the live `onSnapshot` subscriptions |
| `src/ui.js` | Every screen. One `render()` drives the whole app from state |
| `src/voice.js` | Speech recognition + splitting a spoken sentence into amount and description. Tested |
| `src/receipt.js` | Image compression, the Worker call, and validating what came back. Tested |
| `src/auth.js` | Google sign-in and household membership |
| `worker/index.js` | Cloudflare Worker. Verifies a Firebase token, then calls Claude |

## Invariants — breaking these breaks correctness

These are decided, not accidental. The reasoning for each is spelled out under
[*Deliberate decisions*](README.md#deliberate-decisions) in the README; read it
before changing any of them.

1. **Balances are never stored, always derived** from transactions. A stored
   balance diverges from the truth after the first sync hiccup and then you
   cannot tell which number to trust.
2. **Exchange rate is derived too.** An exchange stores `from` and `to`; the rate
   is computed. Storing the rate as the primary value makes the books fail to
   balance by rounding.
3. **One document per record**, never one big document. Two people recording at
   the same moment would have the last write erase the first.
4. **`audit/` is append-only** — `allow update, delete: if false` in the rules,
   for everyone. That is the whole reason "who changed what" is worth trusting.
5. **`render()` pauses during dictation and receipt reading.** Both land their
   results on live form fields; an arriving snapshot that rebuilds the DOM
   underneath drops the value into a detached node and it is silently lost.
6. **Receipt images live in Firestore, not Storage**, outside the entry document
   and outside `months/`. Firestore queues writes while offline; Storage does
   not. Outside the entry because `entries` has a live listener. Outside
   `months/` because closing a month deletes its entries and a receipt has to
   outlive the month it was spent in.
7. **A wrong reading is worse than no reading.** `normalise()` in
   `src/receipt.js` rejects implausible amounts and dates rather than guessing,
   and the prompt tells the model to return `null`. An unread field stays empty
   and the user types it.

## Language

**The UI is Levantine Arabic. The docs are English.** Keep it that way.

User-facing strings are deliberately spoken, not formal — match the tone of the
ones already there. Code identifiers, comments, commit messages, and everything
in `README.md`, `SETUP.md`, and this file are English, so that someone who does
not read Arabic can still set the app up and work on it.
