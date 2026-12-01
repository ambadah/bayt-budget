import assert from "node:assert/strict";
import test from "node:test";
import { parseSpoken, normalise, mergeDictation } from "../src/voice.js";

test("digits spoken after a currency word become the amount", () => {
  assert.deepEqual(parseSpoken("خضرة من السوق ٥٠ شيكل"),
    { note: "خضرة من السوق", amount: 50 });
  assert.deepEqual(parseSpoken("بنزين 120 شيكل"), { note: "بنزين", amount: 120 });
});

test("a number the sentence ends on is the amount", () => {
  assert.deepEqual(parseSpoken("خضرة من السوق خمسين"),
    { note: "خضرة من السوق", amount: 50 });
  assert.deepEqual(parseSpoken("دفعة أولى 250"), { note: "دفعة أولى", amount: 250 });
});

test("a count inside the description is left alone", () => {
  // No currency word and not trailing, so the 2 stays in the note.
  assert.deepEqual(parseSpoken("٢ كيلو بندورة"), { note: "٢ كيلو بندورة", amount: null });
  assert.deepEqual(parseSpoken("٣ أكياس خبز بعشرين شيكل"),
    { note: "٣ أكياس خبز", amount: 20 });
});

test("spelled-out hundreds and thousands", () => {
  assert.equal(parseSpoken("كسوة العيد تلات ميه وخمسين شيكل").amount, 350);
  assert.equal(parseSpoken("إيجار ألف وميتين شيكل").amount, 1200);
  assert.equal(parseSpoken("مياه ميه وعشرين").amount, 120);
  assert.equal(parseSpoken("هدية ميتين شيكل").amount, 200);
  assert.equal(parseSpoken("قسط ألفين").amount, 2000);
});

test("teens and units as Palestinians say them", () => {
  assert.equal(parseSpoken("فلافل خمستاشر شيكل").amount, 15);
  assert.equal(parseSpoken("كعك سبعة شواكل").amount, 7);
  assert.equal(parseSpoken("مواصلات تلاتين").amount, 30);
});

test("the clitic ب does not swallow the number", () => {
  assert.deepEqual(parseSpoken("تصليح الغسالة بمية وخمسين شيكل"),
    { note: "تصليح الغسالة", amount: 150 });
  // …and «وحدة» must survive, even though it opens with a و.
  assert.equal(parseSpoken("علبة وحدة").amount, 1);
});

test("a dangling preposition is dropped with its number", () => {
  assert.deepEqual(parseSpoken("نقوط زواج ب 100"), { note: "نقوط زواج", amount: 100 });
});

test("decimals survive", () => {
  assert.equal(parseSpoken("حلاوة 12.5 شيكل").amount, 12.5);
});

test("a sentence with no number is all note", () => {
  assert.deepEqual(parseSpoken("خضرة من السوق"), { note: "خضرة من السوق", amount: null });
  assert.deepEqual(parseSpoken(""), { note: "", amount: null });
  assert.deepEqual(parseSpoken(null), { note: "", amount: null });
});

test("a bare number is an amount with no note", () => {
  assert.deepEqual(parseSpoken("خمسين"), { note: "", amount: 50 });
});

test("a trailing number that is not a price still parses — hence the confirm step", () => {
  // Nothing in the text distinguishes this from a price, so the UI fills the
  // amount box and waits for a second tap rather than writing 2 shekels.
  assert.deepEqual(parseSpoken("قسط رقم 2"), { note: "قسط رقم", amount: 2 });
});

test("normalise folds the spellings a recogniser mixes", () => {
  // مئة and مية have to collapse onto one key, or half the hundreds miss.
  assert.equal(normalise("مِئَة"), normalise("مية"));
  assert.equal(normalise("٤٢"), "42");
  assert.equal(normalise("أربعين"), "اربعين");
});

test("مئة and مية are both hundreds", () => {
  assert.equal(parseSpoken("كهرباء أربع مئة شيكل").amount, 400);
  assert.equal(parseSpoken("كهرباء أربع مية شيكل").amount, 400);
});

// ── correcting by talking again ────────────────────────────────────────────
test("a second utterance replaces the amount and leaves the note alone", () => {
  assert.deepEqual(mergeDictation("خضرة من السوق", "ستين شيكل"),
    { note: "خضرة من السوق", amount: 60 });
});

test("repeating the whole sentence to fix the price does not double the note", () => {
  assert.deepEqual(mergeDictation("خضرة من السوق", "خضرة من السوق بستين شيكل"),
    { note: "خضرة من السوق", amount: 60 });
  // …including when the spelling drifts between the two passes.
  assert.deepEqual(mergeDictation("كسوه العيد", "كِسوة العيد تلات ميه"),
    { note: "كسوه العيد", amount: 300 });
});

test("genuinely new words are added, not swapped in", () => {
  assert.deepEqual(mergeDictation("خضرة", "وبندورة بعشرين شيكل"),
    { note: "خضرة وبندورة", amount: 20 });
});

test("an utterance with no price leaves the amount for the caller to keep", () => {
  assert.deepEqual(mergeDictation("خضرة", "من السوق"),
    { note: "خضرة من السوق", amount: null });
});

test("merging into an empty note is just the utterance", () => {
  assert.deepEqual(mergeDictation("", "بنزين 120 شيكل"), { note: "بنزين", amount: 120 });
  assert.deepEqual(mergeDictation(null, "خمسين"), { note: "", amount: 50 });
});
