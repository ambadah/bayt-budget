// الفاتورة — صوّر فاتورة، تتضغط، وتُقرأ منها المبلغ والتاريخ والمحل.
//
// Two halves, deliberately kept apart. `fitBox` and `normalise` are pure and
// unit tested in test/receipt.test.js; everything else needs a camera, a canvas
// and the network, so it only runs in the browser.
//
// Why the reading goes through a worker and not straight from here: the
// Anthropic key would be readable by anyone who opened devtools. The worker
// holds the key and only answers requests carrying a Firebase token signed for
// this project — see worker/index.js.

import { normalise as foldDigits } from "./voice.js";
import { todayISO } from "./model.js";

/** A message already written for the user — show it, don't wrap it. */
export class ReceiptError extends Error {}

// A receipt is tall, narrow and printed in small type: resolution along the
// long edge is what decides whether the total is legible. 1600px keeps a
// supermarket roll readable and lands around 150–300KB, well under the 1MB
// ceiling on a Firestore document.
const MAX_EDGE = 1600;
const BUDGET = 400_000;
const QUALITIES = [0.72, 0.6, 0.5, 0.4];
// Big enough to recognise which shop it was in a list, small enough to sit on
// the entry document itself without weighing down the month's listener.
const THUMB_EDGE = 96;

/** Scale `w`×`h` down so its long edge fits `maxEdge`. Never scales up. */
export function fitBox(w, h, maxEdge) {
  const ww = Number(w) > 0 ? Number(w) : 1;
  const hh = Number(h) > 0 ? Number(h) : 1;
  const long = Math.max(ww, hh);
  const k = long > maxEdge ? maxEdge / long : 1;
  return { w: Math.max(1, Math.round(ww * k)), h: Math.max(1, Math.round(hh * k)) };
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const done = (fn, arg) => { URL.revokeObjectURL(url); fn(arg); };
    img.onload = () => done(resolve, img);
    img.onerror = () => done(reject, new ReceiptError("ما قدرنا نفتح هذي الصورة."));
    img.src = url;
  });
}

/**
 * Draw at the given size. Phones write the orientation into EXIF rather than
 * rotating the pixels; browsers apply it when an <img> is drawn to a canvas,
 * which is why the photo goes through an element and not createImageBitmap.
 */
function draw(img, w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  // JPEG has no alpha; without a backdrop a transparent source turns black and
  // the receipt becomes unreadable.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

const toBlob = (canvas, q) =>
  new Promise((resolve, reject) => canvas.toBlob(
    (b) => (b ? resolve(b) : reject(new ReceiptError("ما قدرنا نضغط الصورة."))),
    "image/jpeg",
    q,
  ));

/** Compress down the quality ladder until the blob fits the budget. */
async function shrink(img, edge) {
  const box = fitBox(img.naturalWidth || img.width, img.naturalHeight || img.height, edge);
  const canvas = draw(img, box.w, box.h);
  let blob = await toBlob(canvas, QUALITIES[0]);
  for (let i = 1; i < QUALITIES.length && blob.size > BUDGET; i++) {
    blob = await toBlob(canvas, QUALITIES[i]);
  }
  return { blob, ...box };
}

/**
 * Turn a camera file into what gets stored: a compressed photo, its size, and
 * a thumbnail small enough to ride along on the entry itself.
 */
export async function prepare(file) {
  if (!file || !String(file.type || "").startsWith("image/")) {
    throw new ReceiptError("هذا الملف مش صورة.");
  }
  const img = await loadImage(file);
  let shot = await shrink(img, MAX_EDGE);
  // Lowest quality and still over budget — a huge or very busy photo. Halve
  // the long edge once; a document Firestore refuses to write is worth less
  // than a smaller picture.
  if (shot.blob.size > BUDGET) shot = await shrink(img, Math.round(MAX_EDGE / 2));

  const t = fitBox(shot.w, shot.h, THUMB_EDGE);
  const thumb = draw(img, t.w, t.h).toDataURL("image/jpeg", 0.5);

  return { blob: shot.blob, w: shot.w, h: shot.h, thumb };
}

// ── what the model read ────────────────────────────────────────────────────

const JUNK = new Set(["", "null", "none", "n/a", "na", "unknown", "غير معروف", "-", "—"]);

/** A printed total, or null. Rejects anything that cannot be a shop receipt. */
function amountOf(v) {
  if (v == null || typeof v === "boolean") return null;
  const n = parseFloat(
    foldDigits(v)                  // Arabic-Indic digits → 0-9
      // U+066B ARABIC DECIMAL SEPARATOR has to become a point BEFORE the strip
      // below, or «٨٧٫٥» loses its separator and reads as 875 — a figure ten
      // times too big that looks perfectly plausible in the form.
      .replace(/٫/g, ".")
      .replace(/[\s,٬'`]/g, "")    // thousands separators
      .replace(/[^\d.\-]/g, ""),   // currency marks, stray letters
  );
  // A receipt total is positive, and a household shop receipt does not reach a
  // million shekels — a number that big is a misread barcode, phone number or
  // tax id, not a price.
  if (!isFinite(n) || n <= 0 || n >= 1e6) return null;
  return Math.round(n * 100) / 100;
}

/**
 * A purchase date, or null. Only a real calendar day counts, and only one that
 * has already happened — a future date means the year or the day/month order
 * was misread, and a wrong date files the purchase in the wrong month.
 */
function dateOf(v, today) {
  const s = foldDigits(v).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  if (s > today || s < "2000-01-01") return null;
  return s;
}

function merchantOf(v) {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  if (JUNK.has(s.toLowerCase())) return null;
  return s.slice(0, 60) || null;
}

function currencyOf(v) {
  const s = String(v ?? "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 5);
  return s.length === 3 ? s : null;
}

/**
 * Clean up what the worker sent back. Everything is optional: an unreadable
 * field comes back null and the form keeps whatever was already in it, which
 * is the whole point — a wrong figure is worse than an empty one.
 */
export function normalise(raw, today = todayISO()) {
  const d = raw && typeof raw === "object" ? raw : {};
  return {
    amount: amountOf(d.total),
    date: dateOf(d.date, today),
    merchant: merchantOf(d.merchant),
    currency: currencyOf(d.currency),
  };
}

// ── asking the worker ──────────────────────────────────────────────────────

/** False when no worker is configured, so the camera button can stay hidden. */
export const canRead = () => Boolean(import.meta.env.VITE_RECEIPT_URL);

const HTTP_TEXT = {
  401: "انتهت صلاحية الجلسة. اطلع واطلع ارجع سجّل دخول.",
  403: "هذا الحساب مش مسموح له يقرأ الفواتير.",
  413: "الصورة كبيرة كتير. صوّر الفاتورة لحالها من أقرب.",
  429: "الخدمة مشغولة هلأ. استنى شوي وجرّب.",
};

/**
 * Send the compressed photo for reading. `token` is the caller's Firebase ID
 * token — passed in rather than read from the store here, so this module stays
 * free of Firebase and testable under plain node.
 *
 * Throws a ReceiptError whose message is already addressed to the user; the
 * caller shows it and leaves the photo attached so the amount can be typed.
 */
export async function read(blob, token) {
  const endpoint = import.meta.env.VITE_RECEIPT_URL;
  if (!endpoint) throw new ReceiptError("قراءة الفواتير مش مفعّلة.");
  if (!navigator.onLine) {
    throw new ReceiptError("قراءة الفاتورة بدها إنترنت. الصورة محفوظة — اكتب المبلغ بالصوت أو بالكيبورد.");
  }
  if (!token) throw new ReceiptError("لازم تكون مسجّل دخول.");

  let res;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": blob.type || "image/jpeg",
      },
      body: blob,
      // A stuck request must not leave the button spinning forever.
      signal: AbortSignal.timeout?.(45_000),
    });
  } catch (err) {
    throw new ReceiptError(err?.name === "TimeoutError"
      ? "القراءة أخذت وقت طويل. الصورة محفوظة — جرّب كمان مرة أو اكتب المبلغ."
      : "ما قدرنا نوصل للخدمة. الصورة محفوظة — اكتب المبلغ.");
  }

  if (!res.ok) {
    throw new ReceiptError(HTTP_TEXT[res.status]
      || "ما زبطت قراءة الفاتورة. الصورة محفوظة — اكتب المبلغ.");
  }

  const body = await res.json().catch(() => null);
  const out = normalise(body);
  if (out.amount == null) {
    // Said plainly: the photo is kept, the number is not there. Guessing would
    // be worse — a silently wrong total is the one failure he cannot spot.
    throw new ReceiptError("ما قدرنا نقرأ المبلغ من الصورة. الصورة محفوظة — اكتبه بإيدك.");
  }
  return out;
}
