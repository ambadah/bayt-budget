# Setup

This file is written so an **AI agent** (Claude Code, ChatGPT) can read it and do
the setup with you, step by step. It reads fine on its own if you would rather do
it by hand.

The instance you run is *yours*: your own Firebase project, your data, no
connection to anyone else's copy. There is no shared server and no account you
share with anyone.

**Time:** 15–20 minutes, most of it clicking around a browser.
**Cost:** nothing. All of it fits inside the free tiers (Firebase Spark +
Cloudflare).

## Who needs this and who does not

An important distinction that saves you this entire guide if you are the second
kind of person:

- **Starting a new household** — you and your partner want your own budget.
  Follow this whole file; the other person then joins your instance.
- **Joining a household that already exists** — whoever runs it adds your email
  from inside the app (**إعدادات → مين يقدر يستخدم الميزانية**, Settings → who can
  use the budget). You then open the link they send you and sign in with Google.
  **You need none of this file** — no Firebase project, no install, nothing.

Friends get their **own independent copy**, not an account on yours: one Firebase
project per household. No shared server, and nobody sees anybody's numbers.

---

<!-- ─────────────────────────────────────────────────────────────────── -->
<!--  AGENT PROTOCOL — read this whole file before running anything.    -->
<!-- ─────────────────────────────────────────────────────────────────── -->

## Agent protocol

You are setting this app up on the user's machine. Read this section fully, then
work through **Steps 1–8** below in order.

**Reply to the user in the language they are speaking.** Keep it short — one line
per step, not a lecture.

**Split of work.** Some steps need a browser and a Google login, so they are the
user's to do; the rest is yours.

| Marker | Who does it |
|---|---|
| 🧑 **User** | The user, in a browser. Tell them exactly what to click, then **stop and wait** for them to confirm or paste a value back. Do not guess the values. |
| 🤖 **Agent** | You, in the terminal. Run it, read the output, fix what breaks. |

**Hard rules.**

1. **Never invent Firebase config values.** `VITE_FB_API_KEY`, `VITE_FB_APP_ID`,
   and the project id come from the user's own Firebase console. If you do not
   have them, stop and ask. A plausible-looking fake key fails at runtime with a
   confusing error, which is worse than waiting.
2. **Never commit `.env`, `.firebaserc`, or `worker/.dev.vars`.** They are
   git-ignored for a reason. Do not `git add -f` them.
3. **Do not skip Step 5 (rules).** Without it Firestore denies every read and
   write, and the app looks broken for a reason that has nothing to do with the
   code.
4. **Verify, do not assume.** After Step 6, actually load the dev server and
   check the console for errors before telling the user it works. If you have
   browser or preview tooling, use it; otherwise ask the user what they see on
   screen and in the browser console.
5. **Stop on the first real failure.** Report the actual error text. Do not
   continue to the next step hoping it resolves itself.

**What done looks like:** the user signs in with Google, lands on the main
screen, adds one item, records one transaction, and it survives a page reload.
Anything less is not done.

---

## 1. Node 20 or newer

🤖 **Agent**

```bash
node -v
```

Must be `v20` or above. If it is lower, or the command is missing:

```bash
nvm install && nvm use      # reads .nvmrc
```

> On some machines an older Node sits earlier in `PATH` even after `nvm use`. If
> `node -v` keeps reporting an old version, run `nvm use` in the same shell you
> will run `npm run dev` from — do not rely on a different terminal tab.

---

## 2. Install

🤖 **Agent**

```bash
npm install
```

---

## 3. Firebase project

🧑 **User** — this is in a browser; the agent cannot do it.

At [console.firebase.google.com](https://console.firebase.google.com):

1. **Add project** → any name (`bayt-<yourname>`, say) → **skip** Google
   Analytics.
2. **Build → Authentication** → Get started → Sign-in method → **Google** →
   Enable → Save.
3. **Build → Firestore Database** → Create database → choose **production
   mode** → pick the nearest location (this cannot be changed later) → Enable.
4. **⚙️ Project settings** → General → scroll to *Your apps* → the web icon
   `</>` → register the app with any nickname → **do not** add Firebase Hosting
   here.
5. Under *SDK setup and configuration* choose **Config**. You will see something
   like:

   ```js
   const firebaseConfig = {
     apiKey: "AIza...",
     authDomain: "bayt-xxx.firebaseapp.com",
     projectId: "bayt-xxx",
     appId: "1:123...:web:abc..."
   };
   ```

**Paste that to the agent as-is.** The `apiKey` is not a secret — it ships in the
browser bundle by design. The protection comes from `firestore.rules`, not from
hiding it (see *Security* in [README.md](README.md#security)).

🤖 **Agent:** wait for these values. If the user pastes the config, take
`apiKey`, `authDomain`, `projectId`, and `appId` from it. If they paste a
screenshot or something incomplete, ask for the missing field by name. Do not
fill in anything yourself.

---

## 4. The `.env` file

🤖 **Agent**

```bash
cp .env.example .env
```

Then fill it with the values from Step 3:

```
VITE_FB_API_KEY=AIza...
VITE_FB_AUTH_DOMAIN=bayt-xxx.firebaseapp.com
VITE_FB_PROJECT_ID=bayt-xxx
VITE_FB_APP_ID=1:123...:web:abc...
VITE_HOUSEHOLD_ID=bayt
VITE_ALLOWED_EMAILS=you@gmail.com,partner@gmail.com
VITE_RECEIPT_URL=
```

🧑 **User:** `VITE_ALLOWED_EMAILS` is the Google addresses for you and whoever
you are sharing the budget with — **lowercase**, comma separated.

> **Why that line matters:** your Firebase project accepts a sign-in from any
> Google account on earth. What keeps a stranger from reading your data is this
> line plus the rules. Without it, the household document is created with an
> empty invite list.
>
> It is only used the first time the household is created. After that, invites
> are managed inside the app (**إعدادات → مين يقدر يستخدم الميزانية**) — not by
> rebuilding.

Leave `VITE_RECEIPT_URL` empty. It is optional and handled in Step 8.

---

## 5. Deploy the rules — do not skip this

🤖 **Agent**

```bash
cp .firebaserc.example .firebaserc
```

Change `default` to the user's `projectId`. Then:

```bash
npx firebase login          # opens a browser
npx firebase use <projectId>
npm run rules               # deploys firestore.rules
```

🧑 **User:** `firebase login` opens a browser — sign in with the same Google
account you created the project with.

> We chose production mode in Step 3, which means Firestore currently denies
> everything. `npm run rules` replaces that default with the project's rules.
> Without it you will sign in successfully and see an empty screen with
> `permission-denied` in the console — while the code is perfectly fine.

---

## 6. Run it

🤖 **Agent**

```bash
npm test         # the money math — all of it must pass
npm run dev      # http://localhost:5173
```

Load the page and confirm: no errors in the console, and the Google sign-in
button is visible.

🧑 **User:** sign in with Google → add one item → record one transaction →
reload the page and confirm the transaction is still there.

🤖 **Agent:** if the user says it did not work, check *When something goes wrong*
below before touching any code. Almost everything that fails here is
configuration, not code.

---

## 7. Deploy (so it works on your phone)

It runs on `localhost`, but this app is meant to live on your phone.

🤖 **Agent**

```bash
npm run deploy      # build + hosting + rules
```

🧑 **User**, after the first deploy — **this step is required:** Firebase console
→ Authentication → Settings → **Authorized domains** → Add domain →
`<projectId>.web.app`. Without it, sign-in fails on the deployed domain while
still working on localhost, which is what makes it confusing.

Then on your phone, open `https://<projectId>.web.app` and **add it to the home
screen** — not cosmetic, and there is a technical reason:
[README → Installing on a phone](README.md#installing-on-a-phone).

---

## 8. Receipt reading (optional — skip it at first)

The app is complete without it: the camera button still attaches the photo, it
just does not read anything off it. And if you leave `VITE_RECEIPT_URL` empty,
the button never appears at all.

You need: a Cloudflare account (free) and an Anthropic API key (pay per use,
~2¢ per receipt). Details in
[README → Receipt reading](README.md#receipt-reading-optional).

🤖 **Agent:** do not start this step unless the user explicitly asks for it. It
needs two new accounts and a paid key, and it is not part of the core setup.

---

## When something goes wrong

🤖 **Agent:** match what the user saw against the first column. Most of these are
configuration, so rule them out before editing code.

| What you see | Cause | Fix |
|---|---|---|
| Empty screen + `permission-denied` in the console | rules were never deployed | `npm run rules` (Step 5) |
| `Missing or insufficient permissions` after a successful sign-in | your email is not in `invitedEmails` | see the next row |
| Signed in but reads nothing, and the rules *are* deployed | the household was created before your email was in `VITE_ALLOWED_EMAILS` | in the Firestore console: `households/<hid>` → add your email, lowercase, to the `invitedEmails` array |
| `auth/unauthorized-domain` | the deployed domain is not authorised | Authentication → Settings → Authorized domains → add `<projectId>.web.app` (Step 7) |
| `auth/configuration-not-found` | the Google provider is not enabled | Authentication → Sign-in method → Google → Enable (Step 3) |
| `Firebase: Error (auth/invalid-api-key)` | `VITE_FB_API_KEY` is missing or truncated | copy it from the console again, and make sure you restarted `npm run dev` — Vite reads `.env` only at startup |
| Edited `.env` and nothing changed | same cause | stop `npm run dev` and start it again |
| `firebase: command not found` | `firebase-tools` is a local dependency, not global | use `npx firebase ...`, not `firebase ...` |
| `HTTP Error: 403` while deploying | signed in as the wrong Google account, or pointed at the wrong project | `npx firebase logout && npx firebase login`, then `npx firebase use <projectId>` |
| The phone shows an old version after deploying | the service worker is holding the old build | fully close the installed app and reopen it. The update lands on the next launch |
| The mic button does nothing in the installed app on iOS | a WebKit bug, fixed in Safari 26 | use the keyboard's mic. The app points you there on its own |
| No camera button | `VITE_RECEIPT_URL` is empty | intended. See Step 8 |

---

## Files never to commit

`.gitignore` covers these, but so you know why:

| File | Why |
|---|---|
| `.env` | your project's config. Not secret in the security sense, but yours, and confusing to anyone else |
| `.firebaserc` | points `firebase deploy` at a specific project. Copied from `.firebaserc.example`, stays local |
| `worker/.dev.vars` | **contains the Anthropic key.** This one is a real secret |
| `.certs/`, `dist/`, `node_modules/` | generated |
