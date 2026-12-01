// الكتابة بالصوت — dictation over the Web Speech API, plus a parser that pulls
// the amount out of a spoken Palestinian sentence. The parsing half is pure, so
// it is unit tested in test/voice.test.js.

const Rec = typeof window !== "undefined"
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : null;

// Chrome ships `ar-PS` (Arabic — Palestine). Safari recognises the tag but some
// builds reject anything outside their shipped list with
// `language-not-supported`, so walk down to nearby Levantine tags and finally
// plain `ar` rather than failing the first time.
const LANGS = ["ar-PS", "ar-JO", "ar"];

export const supported = () => Boolean(Rec);

let session = null;

export const listening = () => Boolean(session);

// ── on-device recognition (works with no network) ──────────────────────────
// Chrome 139+ can run recognition locally once the language pack is fetched.
// Everywhere else the audio is streamed to the vendor's servers, so dictation
// needs a connection. Probed once at boot and cached.
const local = { lang: null, downloadable: null, probed: false };

const canProbe = () => Boolean(Rec && typeof Rec.available === "function");

export const offlineReady = () => Boolean(local.lang);
export const offlineInstallable = () => Boolean(!local.lang && local.downloadable);
export const offlineKnown = () => local.probed;

/** Find a locale this device can transcribe offline. Safe to call repeatedly. */
export async function prepare() {
  if (local.probed || !canProbe()) { local.probed = true; return; }
  for (const lang of LANGS) {
    try {
      const r = await Rec.available({ langs: [lang], processLocally: true, quality: "dictation" });
      if (r === "available") { local.lang = lang; break; }
      if ((r === "downloadable" || r === "downloading") && !local.downloadable) {
        local.downloadable = lang;
      }
    } catch { break; }   // older build without the static probe
  }
  local.probed = true;
}

/**
 * Download the pack so dictation keeps working with no signal. Must be called
 * straight from a tap — the browser demands transient activation.
 */
export async function installOffline() {
  const lang = local.downloadable;
  if (!lang || typeof Rec.install !== "function") return false;
  const ok = await Rec.install({ langs: [lang], quality: "dictation" });
  if (ok) { local.lang = lang; local.downloadable = null; }
  return ok;
}

/** Throw the utterance away. For leaving the screen — see `finish()` to keep it. */
export function stop() {
  if (!session) return;
  const s = session;
  session = null;
  s.cancelled = true;
  clearTimeout(s.timer);
  try { s.rec?.abort(); } catch { /* already finished */ }
  s.onState?.("idle");
}

/**
 * End the dictation the way a tap on a lit mic means it: stop listening, but
 * keep what was heard. `stop()` aborts, and an aborted session never reaches
 * `onFinal` — so tapping the button to finish speaking used to discard the
 * whole sentence, amount and all, leaving only the raw interim text behind.
 */
export function finish() {
  const s = session;
  if (!s || s.finishing) return;
  s.finishing = true;
  // The button stops pulsing on the tap; the engine can take a moment to settle.
  s.onState?.("idle");
  try { s.rec?.stop(); } catch { /* nothing to stop */ }
  // Not every engine answers stop() with a result event. Put a floor under it:
  // after a beat, take what was already heard and close the session ourselves.
  s.timer = setTimeout(() => {
    if (session !== s) return;
    session = null;
    try { s.rec?.abort(); } catch { /* already finished */ }
    s.deliver?.();
  }, 1200);
}

// iOS shipped the API inside home-screen web apps but left it dead until
// iOS 26 — it either aborts instantly or never starts at all (WebKit 225298).
// The keyboard's own mic key keeps working there, so point at it.
const iosStandalone = () =>
  typeof navigator !== "undefined" && navigator.standalone === true;

const INSTALLED_HINT =
  "الكتابة بالصوت ما بتشتغل جوّا التطبيق المثبّت على نسخة iOS عندك. " +
  "استعمل زر المايك اللي على الكيبورد، أو افتح الميزانية من Safari.";

function errorText(code) {
  switch (code) {
    // The user said nothing — not worth a toast.
    case "no-speech": return null;
    // stop() swallows the abort the user asked for, so anything reaching here
    // is the session dying on its own.
    case "aborted":
      return iosStandalone() ? INSTALLED_HINT : "انقطع التسجيل — جرّب كمان مرة.";
    case "not-allowed": case "service-not-allowed":
      return "المايك ممنوع. اسمح للموقع بالمايكروفون من إعدادات المتصفح وجرّب كمان مرة.";
    case "audio-capture": return "ما لقينا مايك على هذا الجهاز.";
    case "network": return "الكتابة بالصوت بدها إنترنت.";
    case "language-not-supported": return "جوالك ما بيدعم التسجيل بالعربي.";
    case "never-started": return iosStandalone() ? INSTALLED_HINT : "ما زبط التسجيل — جرّب كمان مرة.";
    default: return "ما زبط التسجيل — جرّب كمان مرة.";
  }
}

/**
 * Record one utterance. `onPartial` fires as the text forms, `onFinal` once with
 * the whole thing, `onState` with "listening" | "idle". Returns a stopper.
 */
export function start({ onPartial, onFinal, onState, onError } = {}) {
  if (!Rec) {
    onError?.("المتصفح ما بيدعم الكتابة بالصوت.");
    return () => {};
  }
  // Without a pack on the device the audio has to reach a server. Say so now
  // rather than opening the mic and dying on a network error seconds later.
  if (!navigator.onLine && !local.lang) {
    onError?.("الكتابة بالصوت بدها إنترنت. حمّل العربي على الجهاز من الإعدادات وبتشتغل بدونه.");
    return () => {};
  }
  stop();

  // The installed pack goes first: offline it is the only one that can work,
  // and online it is still faster and keeps the audio on the phone.
  const langs = local.lang
    ? [local.lang, ...LANGS.filter((l) => l !== local.lang)]
    : LANGS;

  let langIdx = 0;
  let text = "";       // the chunks the engine committed
  let partial = "";    // the tail it has heard but not promoted yet
  const s = { rec: null, cancelled: false, finishing: false, onState, timer: null };
  session = s;

  // Exactly one delivery per session, whoever gets there first: the engine's
  // own `onend`, the post-stop() floor in finish(), or the start watchdog.
  // Interim text counts — an engine that ends without promoting its last result
  // has still heard the sentence, and dropping it loses the amount with it.
  let delivered = false;
  const deliver = () => {
    if (delivered) return;
    delivered = true;
    onFinal?.(`${text} ${partial}`.replace(/\s+/g, " ").trim());
  };
  s.deliver = deliver;

  const run = () => {
    const rec = new Rec();
    // Each retry gets its own flag: a superseded attempt still fires `onend`,
    // and that must not be mistaken for the end of the dictation.
    const attempt = { superseded: false, error: null };
    s.rec = rec;
    rec.lang = langs[langIdx];
    if (local.lang && rec.lang === local.lang) rec.processLocally = true;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    // An API that accepts start() and then never calls anything back would
    // leave the button stuck on «اتكلّم…» forever. Give it three seconds.
    const watchdog = setTimeout(() => {
      if (attempt.superseded || attempt.started || s.cancelled) return;
      attempt.superseded = true;
      try { rec.abort(); } catch { /* nothing to abort */ }
      if (session === s) session = null;
      onState?.("idle");
      onError?.(errorText("never-started"));
    }, 3000);
    const settle = () => clearTimeout(watchdog);

    rec.onstart = () => {
      attempt.started = true;
      settle();
      if (!s.cancelled) onState?.("listening");
    };

    rec.onresult = (ev) => {
      attempt.started = true;
      settle();
      partial = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) text += r[0].transcript;
        else partial += r[0].transcript;
      }
      // While finishing, nothing is listening to partials any more — the button
      // is already idle and `deliver()` will read `text`/`partial` directly.
      if (!s.finishing) onPartial?.(`${text} ${partial}`.replace(/\s+/g, " ").trim());
    };

    rec.onerror = (ev) => {
      settle();
      if (s.cancelled || attempt.superseded) return;
      if (ev.error === "language-not-supported" && langIdx + 1 < langs.length) {
        attempt.superseded = true;
        langIdx++;
        run();
        return;
      }
      attempt.error = ev.error;
    };

    rec.onend = () => {
      settle();
      if (attempt.superseded || s.cancelled) return;
      if (session === s) session = null;
      clearTimeout(s.timer);
      onState?.("idle");
      // A tap to finish makes some builds report `aborted` even though the
      // words arrived — so once we asked it to stop, take the text over the
      // complaint. An error nobody asked for still wins, and leaves the
      // caller to put the box back the way it was.
      const msg = attempt.error && !s.finishing ? errorText(attempt.error) : null;
      if (msg) onError?.(msg);
      else deliver();
    };

    try {
      rec.start();
    } catch {
      settle();
      attempt.superseded = true;
      if (session === s) session = null;
      onState?.("idle");
      onError?.("ما زبط التسجيل — جرّب كمان مرة.");
    }
  };

  run();
  return stop;
}

// ── spoken numbers ─────────────────────────────────────────────────────────
// The recogniser usually returns digits ("٥٠ شيكل"), but not always, so the
// spelled-out forms people actually say are here too.

const UNITS = {
  صفر: 0,
  واحد: 1, وحده: 1, وحد: 1,
  اثنين: 2, اتنين: 2, تنين: 2, اثنان: 2,
  ثلاثه: 3, تلاته: 3, تلات: 3, ثلاث: 3,
  اربعه: 4, اربع: 4,
  خمسه: 5, خمس: 5,
  سته: 6, ست: 6,
  سبعه: 7, سبع: 7,
  ثمانيه: 8, تمانيه: 8, ثمان: 8, تمان: 8,
  تسعه: 9, تسع: 9,
  عشره: 10, عشر: 10,
};

const TEENS = {
  حداشر: 11, احداشر: 11, احدعش: 11, احدعشر: 11,
  طناشر: 12, اطناشر: 12, اتناشر: 12, اثناعشر: 12,
  تلتاشر: 13, ثلاثتاشر: 13, تلاتطعش: 13,
  اربعتاشر: 14, اربعطعش: 14,
  خمستاشر: 15, خمسطعش: 15,
  ستاشر: 16, سطعش: 16,
  سبعتاشر: 17, سبعطعش: 17,
  تمنتاشر: 18, تمنطعش: 18,
  تسعتاشر: 19, تسعطعش: 19,
};

const TENS = {
  عشرين: 20, ثلاثين: 30, تلاتين: 30, اربعين: 40, خمسين: 50,
  ستين: 60, سبعين: 70, ثمانين: 80, تمانين: 80, تسعين: 90,
};

// Hundreds and thousands multiply whatever unit came before them. Keys are
// post-normalise, so «مئة» and «مية» both arrive here as ميه.
const SCALES = { ميه: 100, مايه: 100, الف: 1000 };
// …except these, which already carry their own count.
const PAIRS = { ميتين: 200, الفين: 2000 };

const CURRENCY = new Set([
  "شيكل", "شواكل", "شيقل", "شاقل", "شكل",
  "دولار", "دولارات", "دينار", "دنانير", "يورو", "جنيه", "ليره", "دراهم", "درهم",
]);

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/** Fold the spelling variants people and recognisers both produce. */
export function normalise(s) {
  return String(s ?? "")
    .replace(/[ً-ْٰ]/g, "")        // harakat
    .replace(/ـ/g, "")                        // tatweel
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي");
}

const strip = (s) => s.replace(/^[.,،؛:!؟"'«»()\-–]+|[.,،؛:!؟"'«»()\-–]+$/g, "");

const known = (k) =>
  UNITS[k] != null || TEENS[k] != null || TENS[k] != null ||
  SCALES[k] != null || PAIRS[k] != null;

/** A number token, or null. Handles the clitics — «بخمسين», «وعشرين». */
function numToken(key) {
  if (/^\d+([.,]\d+)?$/.test(key)) {
    return { digits: true, value: parseFloat(key.replace(",", ".")) };
  }
  let k = key;
  // Peel «و» / «ب» / «بـ» only when what is left is itself a number word, so
  // «وحده» (one) survives but «وعشرين» becomes «عشرين».
  while (k.length > 1 && (k[0] === "و" || k[0] === "ب") && !known(k) && known(k.slice(1))) {
    k = k.slice(1);
  }
  if (UNITS[k] != null) return { unit: true, value: UNITS[k] };
  if (TEENS[k] != null) return { value: TEENS[k] };
  if (TENS[k] != null) return { value: TENS[k] };
  if (PAIRS[k] != null) return { value: PAIRS[k] };
  if (SCALES[k] != null) return { scale: SCALES[k] };
  return null;
}

/** «تلات ميه وخمسين» → 350. Returns null when nothing adds up. */
function runValue(parts) {
  let total = 0, pending = 0, seen = false;
  for (const p of parts) {
    if (p.scale) {
      total += (pending || 1) * p.scale;
      pending = 0;
    } else {
      pending += p.value;
    }
    seen = true;
  }
  if (!seen) return null;
  const v = total + pending;
  return v > 0 && isFinite(v) ? v : null;
}

/**
 * Split a dictated sentence into the note and the amount.
 *
 * Only a number that is clearly the price is taken — one glued to a currency
 * word, or the one the sentence ends on. That leaves counts inside the
 * description alone: «٢ كيلو بندورة» keeps its 2.
 */
export function parseSpoken(raw) {
  const words = String(raw ?? "").split(/\s+/).filter(Boolean);
  const tokens = words.map((w) => ({ raw: w, key: strip(normalise(w)) }));

  // Maximal consecutive number runs, stitching a bare «و» between two of them.
  const runs = [];
  let cur = null;
  tokens.forEach((t, i) => {
    const n = numToken(t.key);
    if (n) {
      if (!cur) cur = { start: i, end: i, parts: [] };
      cur.end = i;
      cur.parts.push(n);
      return;
    }
    if (cur && t.key === "و" && numToken(tokens[i + 1]?.key ?? "")) {
      cur.end = i;
      return;
    }
    if (cur) runs.push(cur);
    cur = null;
  });
  if (cur) runs.push(cur);

  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i];
    const after = tokens[run.end + 1];
    const before = tokens[run.start - 1];
    const afterIsMoney = after && CURRENCY.has(after.key);
    const beforeIsMoney = before && CURRENCY.has(before.key);
    const trailing = run.end === tokens.length - 1;
    if (!afterIsMoney && !beforeIsMoney && !trailing) continue;

    const value = runValue(run.parts);
    if (value == null) continue;

    const drop = new Set();
    for (let j = run.start; j <= run.end; j++) drop.add(j);
    if (afterIsMoney) drop.add(run.end + 1);
    if (beforeIsMoney) drop.add(run.start - 1);

    const kept = tokens.filter((_, j) => !drop.has(j));
    // A dangling preposition reads as a typo once its number is gone.
    while (kept.length && /^(ب|بـ|و|على|مقابل)$/.test(strip(normalise(kept.at(-1).raw)))) {
      kept.pop();
    }
    return { note: strip(kept.map((t) => t.raw).join(" ")).trim(), amount: value };
  }

  return { note: String(raw ?? "").trim(), amount: null };
}

/**
 * Fold a fresh utterance into what the note box already holds.
 *
 * Reaching for the mic a second time is how a wrong figure gets fixed, so a
 * spoken price always replaces the one on screen — `amount` is null only when
 * nothing in the sentence was a price. The note grows instead of being
 * replaced, but never with words it already carries: saying the whole sentence
 * over again to correct the amount must not leave «خضرة من السوق» twice.
 */
export function mergeDictation(prevNote, spoken) {
  const { note, amount } = parseSpoken(spoken);
  const prev = String(prevNote ?? "").trim();
  if (!prev || !note) return { note: prev || note, amount };
  const flat = (s) => normalise(s).replace(/\s+/g, " ").trim();
  return {
    note: flat(prev).includes(flat(note)) ? prev : `${prev} ${note}`,
    amount,
  };
}
