// The pure half of src/receipt.js. The other half needs a camera and a canvas.
//
// `normalise` is the guard between a vision model and the household's figures:
// everything it lets through is about to be written into a budget nobody
// re-checks. So most of what follows is about what it must REFUSE.

import { test } from "node:test";
import assert from "node:assert/strict";
import { fitBox, normalise } from "../src/receipt.js";

const TODAY = "2026-11-29";
const read = (raw) => normalise(raw, TODAY);

test("fitBox scales the long edge down and keeps the ratio", () => {
  assert.deepEqual(fitBox(3000, 4000, 1600), { w: 1200, h: 1600 });
  assert.deepEqual(fitBox(4000, 3000, 1600), { w: 1600, h: 1200 });
});

test("fitBox never scales a small photo up", () => {
  assert.deepEqual(fitBox(800, 600, 1600), { w: 800, h: 600 });
  assert.deepEqual(fitBox(1600, 1200, 1600), { w: 1600, h: 1200 });
});

test("fitBox never returns a zero dimension", () => {
  // A 1×4000 sliver rounds to 0.4px wide; a zero-width canvas throws.
  const box = fitBox(1, 4000, 1600);
  assert.ok(box.w >= 1 && box.h >= 1, JSON.stringify(box));
});

test("fitBox survives a missing or absurd size", () => {
  assert.deepEqual(fitBox(undefined, undefined, 1600), { w: 1, h: 1 });
  assert.deepEqual(fitBox(0, -5, 1600), { w: 1, h: 1 });
});

// ── the total ──────────────────────────────────────────────────────────────

test("a plain total comes through rounded to the agora", () => {
  assert.equal(read({ total: 87.5 }).amount, 87.5);
  assert.equal(read({ total: 87.456 }).amount, 87.46);
  assert.equal(read({ total: 12 }).amount, 12);
});

test("a total written as a string is still a total", () => {
  assert.equal(read({ total: "87.50" }).amount, 87.5);
  assert.equal(read({ total: "1,234.50" }).amount, 1234.5);
  assert.equal(read({ total: "₪ 87.50" }).amount, 87.5);
  assert.equal(read({ total: "٨٧٫٥" }).amount, 87.5);
  assert.equal(read({ total: "٤٥" }).amount, 45);
});

test("a total that cannot be one is refused, not guessed", () => {
  // Zero, negative and nonsense all mean "I could not read it".
  for (const total of [null, undefined, 0, -20, "", "—", "abc", NaN, Infinity, true, {}]) {
    assert.equal(read({ total }).amount, null, `accepted ${JSON.stringify(total)}`);
  }
});

test("a million-shekel total is a misread barcode, not a grocery bill", () => {
  assert.equal(read({ total: 9_999_999 }).amount, null);
  assert.equal(read({ total: 1_000_000 }).amount, null);
  assert.equal(read({ total: 999_999 }).amount, 999999);
});

// ── the date ───────────────────────────────────────────────────────────────

test("an ISO date comes through", () => {
  assert.equal(read({ date: "2026-11-03" }).date, "2026-11-03");
  assert.equal(read({ date: "٢٠٢٦-١١-٠٣" }).date, "2026-11-03");
});

test("a date that is not a real day is dropped", () => {
  // 31 February parses in JS and silently becomes 2 March — which would file
  // the purchase in the wrong month.
  assert.equal(read({ date: "2026-02-31" }).date, null);
  assert.equal(read({ date: "2026-13-01" }).date, null);
  assert.equal(read({ date: "03/11/2026" }).date, null);
  assert.equal(read({ date: "yesterday" }).date, null);
  assert.equal(read({ date: null }).date, null);
});

test("a future date means the year was misread", () => {
  assert.equal(read({ date: "2026-11-30" }).date, null);
  assert.equal(read({ date: "2062-11-03" }).date, null);
  assert.equal(read({ date: TODAY }).date, TODAY, "today itself is fine");
});

test("a date before the millennium is junk", () => {
  assert.equal(read({ date: "1999-12-31" }).date, null);
});

// ── the shop and the currency ──────────────────────────────────────────────

test("the merchant is tidied, and emptiness is null not an empty note", () => {
  assert.equal(read({ merchant: "  رامي   ليفي  " }).merchant, "رامي ليفي");
  for (const merchant of ["", "   ", "null", "N/A", "unknown", "غير معروف", "—", null]) {
    assert.equal(read({ merchant }).merchant, null, `accepted ${JSON.stringify(merchant)}`);
  }
});

test("a long merchant name is cut, not refused", () => {
  assert.equal(read({ merchant: "س".repeat(200) }).merchant, "س".repeat(60));
});

test("only a three-letter code counts as a currency", () => {
  assert.equal(read({ currency: "ils" }).currency, "ILS");
  assert.equal(read({ currency: "USD" }).currency, "USD");
  for (const currency of ["₪", "shekel", "IL", "", null]) {
    assert.equal(read({ currency }).currency, null, `accepted ${JSON.stringify(currency)}`);
  }
});

// ── the whole answer ───────────────────────────────────────────────────────

test("a full reading comes through intact", () => {
  assert.deepEqual(
    read({ total: "123.40", date: "2026-11-20", merchant: "سوبرماركت الأمل", currency: "ILS" }),
    { amount: 123.4, date: "2026-11-20", merchant: "سوبرماركت الأمل", currency: "ILS" },
  );
});

test("garbage in place of an answer yields all nulls, never a throw", () => {
  const empty = { amount: null, date: null, merchant: null, currency: null };
  for (const raw of [null, undefined, "", 0, [], "not json"]) {
    assert.deepEqual(normalise(raw, TODAY), empty, `threw or guessed on ${JSON.stringify(raw)}`);
  }
});

test("a partial reading keeps what it has", () => {
  // The common case in practice: the total is legible, the creased date is not.
  assert.deepEqual(read({ total: 45, date: "??", merchant: null, currency: "ILS" }), {
    amount: 45, date: null, merchant: null, currency: "ILS",
  });
});
