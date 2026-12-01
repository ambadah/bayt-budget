# bayt-budget

**ميزانية البيت** — a household budget for two people, where the salary arrives
in USD, the spending happens in ILS, and every exchange is recorded as a
transaction at the rate on the day it happened.

The interface is in Levantine Arabic. This README and [SETUP.md](SETUP.md) are
in English so anyone — or any coding agent — can set it up.

- **عليّ / بحوّش / إلي** (owed / saving / mine) — three numbers that answer
  everything
- **A ledger per item** — grouped by day, every transaction named and attributed
- **Dictation** — say *"خضرة من السوق بخمسين شيكل"* and both the note and the
  amount fill in; a second press saying *"ستين شيكل"* corrects just the amount
- **Photograph the receipt** — a camera button next to the mic: the image is
  stored with the transaction, and the amount, date, and shop name fill
  themselves in from it
- **Record from the home screen** — a form at the top with chips for your
  most-used items, without opening the item
- **Two wallets** — the dollars you have not exchanged, and the shekels in your
  pocket
- **Monthly archive** — every transaction and the full edit history
- **Works offline** — anything recorded without a connection sends itself later
- **Live sync** between the two of you

---

## Run your own copy

The instance you run is *yours*: your own Firebase project, your data, no
connection to anyone else's copy. 15–20 minutes, and it costs nothing — all of
it fits inside the free tiers.

**[SETUP.md](SETUP.md) is the full guide**, written so an AI agent can read it
and do the setup with you. Open the folder in Claude Code, or paste this into
ChatGPT:

> Read `SETUP.md` in this repo and follow it step by step to get the app running
> on my machine. Ask me for the values you need from my browser, and do not
> guess any of them.

It also has a troubleshooting table — nearly everything that stops people is
configuration, not code.

### The fast path

If you know Firebase and do not want a guided walkthrough:

```bash
nvm use && npm install                 # Node 20+
cp .env.example .env                   # fill from Firebase console → Project settings
cp .firebaserc.example .firebaserc     # set your projectId
npx firebase login && npx firebase use <projectId>
npm run rules                          # required — without it Firestore denies everything
npm run dev                            # http://localhost:5173
npm run deploy                         # build + hosting + rules
```

In the Firebase console you need: **Authentication** → enable the Google
provider, **Firestore** → create it in production mode, and after the first
deploy **Authentication → Settings → Authorized domains** → add
`<projectId>.web.app`.

> The `VITE_FB_*` values are **not secrets** — they ship in the browser bundle by
> design. The real protection is `firestore.rules`, not hiding them. Which is
> why `VITE_ALLOWED_EMAILS` matters: without it anyone with a Google account can
> sign in (though they can neither read nor write anything — the rules stop
> them).

```bash
npm test         # the money math
```

---

## Receipt reading (optional)

The whole app runs without a server. The one exception is reading receipts: an
Anthropic key cannot live in browser code — anyone who opens devtools can see
it. So there is a small Cloudflare Worker (`worker/`) that holds the key,
verifies who is asking, and calls Claude.

**Without it the app works normally** — the camera button still attaches the
photo, it just does not read anything off it.

```sh
cd worker
npm install
cp .dev.vars.example .dev.vars        # put an Anthropic key here for local testing
```

Edit `worker/wrangler.toml`:

| | |
|---|---|
| `FIREBASE_PROJECT_ID` | same as `VITE_FB_PROJECT_ID` |
| `ALLOWED_EMAILS` | your addresses — **not optional**: any Google account can sign into your project, and without this line the Worker becomes a free Claude proxy for everyone |
| `ALLOWED_ORIGINS` | which origins may call the Worker. Must include the deployed origin, plus your dev origin while testing on a phone (`https://localhost:5178`, say) |

```sh
npx wrangler secret put ANTHROPIC_API_KEY   # the key is never written to a file
npm run deploy
```

Then put the URL it prints into `.env`:

```
VITE_RECEIPT_URL=https://bayt-receipt.<your-subdomain>.workers.dev
```

**Cost:** a receipt photo is roughly 1,800 input and 300 output tokens on Claude
Opus 4.8 — about 2¢ per receipt, so under $2/month for 100 receipts. Cloudflare
Workers is free at this volume. If you want it cheaper, swap `model` for
`claude-haiku-4-5` in `worker/index.js` (a fifth of the cost, and less accurate
on faded thermal receipts).

---

## Installing on a phone

Open the site on your phone and **add it to the home screen**:

- **iOS** — Safari → Share → Add to Home Screen
- **Android** — Chrome → menu → Install app / Add to Home screen

This is not cosmetic. Safari on iOS clears site data for sites you have not
opened in 7 days, which means being logged out of your own budget. An installed
app is exempt from that, and it works offline properly.

---

## Data model

```
households/{hid}                     base, fx, month, carryBase, carryFx, invitedEmails
  members/{uid}                       name, email, joinedAt
  items/{itemId}                      type, name, amount, period, acc, order, updatedBy
  receipts/{id}                       image(bytes), mime, size, w, h, read, by, at
  months/{YYYY-MM}/
    entries/{id}                      itemId, kind(in|out), amount, note, date, by, auto
                                      + receiptId, thumb  (only when a photo is attached)
    income/{id}                       amount, date, by
    exchanges/{id}                    from, to, date, by
    audit/{id}                        at, by, what, field, from, to, itemId
  history/{YYYY-MM}                   full snapshot of a closed month
```

**One document per record, not one big document.** If everything lived in a
single document, two people recording at the same moment would have the last
write erase the first. This way each transaction is independent and nothing
conflicts.

### Deliberate decisions

- **Balances are never stored, always derived.** `بالجيب` (in pocket),
  `باقي عليّ` (still owed), and the fund balance are all computed from
  transactions. Any stored balance diverges from the truth after the first sync
  hiccup, and then you cannot tell which number to trust.
- **The exchange rate is derived too.** An exchange stores `from` and `to` (what
  you paid and what you got); the rate is computed from them. Storing the rate as
  the primary value makes the books fail to balance by rounding.
- **`auto` tracks edits.** Pressing "دفعت" (paid) records a transaction tagged
  `auto` with the item's amount. Change the amount afterwards and that
  transaction follows. Transactions you typed by hand never change — they are a
  record.
- **Saving reserves money, it does not spend it.** Marking "حوّشت" (saved) does
  not take money out of your pocket — it earmarks it. So `بالجيب` shows what is
  *free* and the funds view shows what is reserved. Real spending only happens
  when you pay or withdraw.
- **`audit` is append-only.** The rules forbid update and delete on the edit log
  — for everyone. That is what makes "who changed what" worth trusting.
- **An item page has one job: record a transaction.** Name, amount, and delete
  all live behind "تعديل" (edit), and the history is collapsed. Opening an item
  puts you in front of the form, not in front of settings.
- **One transaction form, in two places.** Most transactions hit the same two or
  three items, so the form is on the home screen too with chips for items —
  `quickTargets()` ranks them by *hand-written* transaction count (`auto` ones do
  not count; they are generated, not intended). The same function renders the
  form in both places so behaviour cannot drift between them, and a spoken
  correction works in both.
- **The ledger is grouped by day.** Sorted by date then `ts`, and a transaction
  that has not reached the server yet has no `ts` — so it sorts first within its
  day, which is correct, since by definition it is the newest thing. Each day has
  a heading and a total, so the date came off the row itself.
- **Dictation understands spoken Arabic, not written.** `src/voice.js` asks for
  `ar-PS` and falls back to `ar-JO` then `ar` if the device refuses the dialect,
  then splits the amount from the note. Only a number glued to a currency, or one
  the sentence ends on, counts as the amount — so "٢ كيلو بندورة" (2kg of
  tomatoes) stays 2kg.
- **The second mic press finishes, it does not cancel.** `abort()` kills the
  session, and a killed session never reaches `onFinal` — so the press that means
  "I'm done talking" used to throw away the sentence, amount included, leaving
  raw text in the note. Now `finish()` calls the engine's `stop()` (which
  delivers the result) with a 1200ms cap for engines that never answer, and
  `abort()` is left for leaving the page — there, cancelling is genuinely what
  you want.
- **Interim text counts.** An engine can end without "finalising" a result that
  did hear the sentence, so discarding it discarded the amount with it.
  `deliver()` fires exactly once per session, from `onend` or from the timeout —
  whichever arrives first.
- **A second utterance corrects the amount without repeating the note.**
  `mergeDictation()` takes the note already in the field and the new sentence:
  a spoken amount always replaces the previous one (that is how you fix a wrong
  number), while the note only *grows* by genuinely new words — so repeating the
  whole sentence does not leave you with "خضرة من السوق" twice.
- **The same splitting works without the mic button.** Press "سجّل" (record) with
  the amount empty and it reads the note and fills the amount from it, so the
  keyboard's own mic gives the same result. But it **fills and waits for a second
  press** rather than recording: "قسط رقم ٢" (instalment no. 2) does not
  accidentally become a 2-shekel transaction.
- **Images live in Firestore, not Storage.** Firestore queues writes while
  offline, so a photo taken in the supermarket with no signal is saved and sends
  itself later. Firebase Storage does not do this — the upload fails on the spot —
  and it also requires upgrading to the Blaze plan. The trade-off is the 1MB
  document limit, so `src/receipt.js` compresses to 1600px and ~150–400KB before
  writing. The raw image is discarded; a receipt stays perfectly legible at that
  size.
- **The image is its own document, outside the transaction and outside
  `months/`.** Outside the transaction because `entries` has a live
  `onSnapshot` — an image inside it means re-downloading that image on every
  change in the month. Outside `months/` because closing a month deletes its
  transactions, and a receipt has to outlive the month it was spent in. The
  transaction carries a `receiptId` and a ~3KB thumbnail for the ledger.
- **The document is written once, after reading finishes.** The rules say
  `allow update: if false` — the image is what it is, and what was read off it is
  saved in the same instant. That is what lets you tell a number read off paper
  from a number you typed.
- **A wrong reading is worse than no reading.** `normalise()` in `receipt.js`
  rejects: zero, negative, or million-scale amounts (that is a barcode, not a
  price), dates that do not exist in the calendar (31 February), and dates in the
  future (meaning the year was misread). The prompt itself tells the model to
  return `null` rather than guess. Whatever was not read stays empty and you type
  it — a wrong number in a budget is one nobody notices.
- **The photo attaches even when reading fails.** No connection, a crumpled
  receipt, the service down: the image is saved, the message is shown, and you
  type the amount by voice or keyboard. Attaching is the feature; reading is a
  convenience on top of it.
- **Deleting a transaction does not delete the image.** The toast offers "تراجع"
  (undo), and an undo that loses the photo is worse than an extra 200KB
  document. The image is only deleted when you abandon it before recording.
- **`render()` pauses during reading**, the same way it pauses during dictation.
  Reading lands its result on the live form fields; if a snapshot arrived and
  rebuilt the screen underneath, the amount would land on a field detached from
  the page and vanish. That is also why the photo's state lives in `view.shot`
  rather than inside the form.
- **The camera button stays the same size in every state.** We tried growing it
  into a chip reading "الفاتورة مرفقة" (receipt attached) — it pushed "سجّل" onto
  a second line on a 375px screen, and the row shifted twice per reading. The
  thumbnail says "attached" more clearly than those two words, in a quarter of
  the width.
- **The Web Speech API does not exist inside an installed app on iOS before 26.**
  ([WebKit 225298](https://bugs.webkit.org/show_bug.cgi?id=225298) — deferred for
  years, then fixed in Safari 26 without documentation.) It fails two ways: an
  immediate `aborted`, or never answering at all — so `voice.js` has a 3-second
  guard and points the user at the keyboard mic. Android works in both cases, but
  needs a connection, since it goes through Google's servers.

---

## Security

| | |
|---|---|
| Who can sign in | any Google account — but the rules let nobody read unless they are in `invitedEmails` |
| Who can write | household members only (`members/{uid}` exists) |
| Attribution | every transaction must have `by == request.auth.uid` — you cannot write in your partner's name |
| Edit log | `allow update, delete: if false` — cannot be altered or erased |
| Closed months | `history/{month}` is written once, then frozen |
| Receipt images | `receipts/{id}` readable and writable by members, `allow update: if false` |
| Anthropic key | never enters the browser — only a Cloudflare secret on the Worker |
| The Worker | answers only to a Firebase token signed for your project, with a verified email present in `ALLOWED_EMAILS` |

To add or remove a member: use **إعدادات → مين يقدر يستخدم الميزانية** (Settings →
who can use the budget) in the app. You can also edit `invitedEmails` on the
household document directly from the console, or change `VITE_ALLOWED_EMAILS` and
redeploy — but that value only seeds the list the first time the household is
created.

---

## Migrating from the old version

If you have data from the version that stored everything in the browser: go to
the **إعدادات** (settings) tab → **استيراد من النسخة القديمة** (import from the
old version) → paste the output of "copy data". Names, amounts, and currencies
come across; transactions and history do not — you start on a clean month.

---

## License

MIT — see [LICENSE](LICENSE).
