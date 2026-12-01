// What happens to a dictation in flight — ending it, cancelling it, and the
// engines that go quiet without ever committing a result. Needs a fake Web
// Speech API in place before the module is evaluated, and one that stays open
// instead of completing inside start(), so each case imports a fresh copy.
import assert from "node:assert/strict";
import test from "node:test";

let seq = 0;

/** A recogniser that does nothing until the test tells it to. */
async function env() {
  const made = [];
  class FakeRec {
    constructor() { this.processLocally = false; made.push(this); }
    static available() { return Promise.resolve("unavailable"); }
    static install() { return Promise.resolve(false); }
    start() { this.onstart?.(); }
    stop() { this.stopped = true; }
    abort() { this.aborted = true; }
  }
  global.window = { SpeechRecognition: FakeRec };
  // Node ships its own getter-only `navigator`, so it has to be redefined.
  Object.defineProperty(global, "navigator", {
    value: { onLine: true }, configurable: true, writable: true,
  });
  const voice = await import(`../src/voice.js?live=${++seq}`);
  return { voice, made };
}

/** The shape the Web Speech API hands to `onresult`. */
function heard(transcript, isFinal) {
  const alt = [{ transcript }];
  alt.isFinal = isFinal;
  return { resultIndex: 0, results: Object.assign([alt], { length: 1 }) };
}

test("tapping the mic to finish keeps the sentence", async () => {
  const { voice, made } = await env();
  let final = null, err = null;
  voice.start({ onFinal: (t) => { final = t; }, onError: (m) => { err = m; } });
  const rec = made[0];

  rec.onresult(heard("ستين شيكل", false));   // heard, not committed yet
  voice.finish();                             // …and the user taps to end it
  assert.equal(rec.stopped, true, "must stop(), which delivers, not abort()");
  assert.equal(rec.aborted, undefined);

  rec.onresult(heard("ستين شيكل", true));    // the engine commits on stop()
  rec.onend();
  assert.equal(final, "ستين شيكل");
  assert.equal(err, null);
});

test("an engine that ends without committing still delivers what it heard", async () => {
  const { voice, made } = await env();
  let final = null;
  voice.start({ onFinal: (t) => { final = t; } });
  made[0].onresult(heard("فلافل خمستاشر شيكل", false));
  made[0].onend();
  assert.equal(final, "فلافل خمستاشر شيكل");
});

test("leaving the screen throws the utterance away", async () => {
  const { voice, made } = await env();
  let final = null;
  voice.start({ onFinal: (t) => { final = t; } });
  made[0].onresult(heard("خضرة من السوق", false));

  voice.stop();
  assert.equal(made[0].aborted, true);
  made[0].onend();
  assert.equal(final, null, "a cancel is a cancel");
  assert.equal(voice.listening(), false);
});

test("an abort the user asked for is not reported as a failure", async () => {
  const { voice, made } = await env();
  let final = null, err = null;
  voice.start({ onFinal: (t) => { final = t; }, onError: (m) => { err = m; } });
  made[0].onresult(heard("مواصلات تلاتين شيكل", false));
  voice.finish();
  // Some builds answer a stop() mid-utterance with an error even though the
  // words made it through.
  made[0].onerror({ error: "aborted" });
  made[0].onend();
  assert.equal(err, null);
  assert.equal(final, "مواصلات تلاتين شيكل");
});

test("an engine that never answers the stop is not waited on forever", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { voice, made } = await env();
  let final = null;
  voice.start({ onFinal: (x) => { final = x; } });
  made[0].onresult(heard("خضرة بخمسين", false));

  voice.finish();
  assert.equal(final, null, "give the engine a moment first");
  t.mock.timers.tick(1300);
  assert.equal(final, "خضرة بخمسين");
  assert.equal(made[0].aborted, true);
  assert.equal(voice.listening(), false);
});

test("the button goes idle on the tap, not when the engine catches up", async () => {
  const { voice, made } = await env();
  const states = [];
  voice.start({ onState: (s) => states.push(s) });
  voice.finish();
  assert.deepEqual(states, ["listening", "idle"]);
  // And the session stays open until the text lands, so a snapshot arriving in
  // between cannot rebuild the form out from under it.
  assert.equal(voice.listening(), true);
  made[0].onend();
  assert.equal(voice.listening(), false);
});

test("a second finish while one is settling is ignored", async () => {
  const { voice, made } = await env();
  let calls = 0;
  voice.start({ onFinal: () => { calls++; } });
  made[0].onresult(heard("كعك سبعة شواكل", true));
  voice.finish();
  voice.finish();
  made[0].onend();
  made[0].onend();
  assert.equal(calls, 1, "onFinal fires exactly once per session");
});
