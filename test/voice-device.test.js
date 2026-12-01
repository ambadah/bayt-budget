// The on-device / offline half of voice.js. Needs a fake Web Speech API in
// place before the module is evaluated, so each case imports a fresh copy.
import assert from "node:assert/strict";
import test from "node:test";

let seq = 0;

/** Install a scripted SpeechRecognition and hand back a fresh voice module. */
async function withEnv({ status = "unavailable", online = true, missingStatics = false } = {}) {
  const installed = [];
  const made = [];

  class FakeRec {
    constructor() { this.processLocally = false; made.push(this); }
    static available({ langs, processLocally }) {
      if (!processLocally) return Promise.resolve("available");
      return Promise.resolve(langs[0] === "ar-PS" ? status : "unavailable");
    }
    static install({ langs }) { installed.push(...langs); return Promise.resolve(true); }
    start() {
      this.onstart?.();
      const alt = [{ transcript: "مواصلات تلاتين شيكل" }];
      alt.isFinal = true;
      this.onresult?.({ resultIndex: 0, results: Object.assign([alt], { length: 1 }) });
      this.onend?.();
    }
    stop() {} abort() {}
  }
  if (missingStatics) { delete FakeRec.available; delete FakeRec.install; }

  global.window = { SpeechRecognition: FakeRec };
  // Node ships its own getter-only `navigator`, so it has to be redefined.
  Object.defineProperty(global, "navigator", {
    value: { onLine: online }, configurable: true, writable: true,
  });
  const voice = await import(`../src/voice.js?case=${++seq}`);
  return { voice, installed, made };
}

test("an installed pack is detected and reported as offline-ready", async () => {
  const { voice } = await withEnv({ status: "available" });
  await voice.prepare();
  assert.equal(voice.offlineReady(), true);
  assert.equal(voice.offlineInstallable(), false);
});

test("a pack that exists but is not downloaded is offered, not claimed", async () => {
  const { voice } = await withEnv({ status: "downloadable" });
  await voice.prepare();
  assert.equal(voice.offlineReady(), false);
  assert.equal(voice.offlineInstallable(), true);
});

test("installing the pack flips it to offline-ready", async () => {
  const { voice, installed } = await withEnv({ status: "downloadable" });
  await voice.prepare();
  assert.equal(await voice.installOffline(), true);
  assert.deepEqual(installed, ["ar-PS"]);
  assert.equal(voice.offlineReady(), true);
  assert.equal(voice.offlineInstallable(), false);
});

test("a browser without the on-device statics degrades quietly", async () => {
  const { voice } = await withEnv({ missingStatics: true });
  await voice.prepare();
  assert.equal(voice.offlineKnown(), true);
  assert.equal(voice.offlineReady(), false);
  assert.equal(voice.offlineInstallable(), false);
});

test("offline with no pack fails fast instead of opening the mic", async () => {
  const { voice, made } = await withEnv({ status: "unavailable", online: false });
  await voice.prepare();
  let err = null;
  voice.start({ onError: (m) => { err = m; } });
  assert.match(err, /بدها إنترنت/);
  assert.equal(made.length, 0, "no recogniser should have been constructed");
});

test("offline with a pack records locally", async () => {
  const { voice, made } = await withEnv({ status: "available", online: false });
  await voice.prepare();
  let final = null;
  voice.start({ onFinal: (t) => { final = t; } });
  assert.equal(final, "مواصلات تلاتين شيكل");
  assert.equal(made.length, 1);
  assert.equal(made[0].lang, "ar-PS");
  assert.equal(made[0].processLocally, true, "must ask for local processing");
});

test("online with a pack still prefers the device", async () => {
  const { voice, made } = await withEnv({ status: "available", online: true });
  await voice.prepare();
  voice.start({});
  assert.equal(made[0].processLocally, true);
});

test("online without a pack uses the cloud and says nothing about offline", async () => {
  const { voice, made } = await withEnv({ status: "unavailable", online: true });
  await voice.prepare();
  let err = null;
  voice.start({ onError: (m) => { err = m; } });
  assert.equal(err, null);
  assert.equal(made[0].processLocally, false);
  assert.equal(made[0].lang, "ar-PS");
});
