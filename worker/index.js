// قارئ الفواتير — the only piece of this app that is not the browser.
//
// It exists for one reason: the Anthropic key cannot ship in a bundle that
// anyone can read. So the browser posts the photo here with the Firebase ID
// token it already has, this verifies the token itself (no Admin SDK — just
// Google's public JWKS and WebCrypto), calls Claude, and returns the figures.
//
// Guard rails, in order of how much they matter:
//  - the token must be signed by Google FOR THIS PROJECT, and unexpired;
//  - its email must be verified and on ALLOWED_EMAILS. Google sign-in lets any
//    Google account authenticate against the project, so without this check the
//    endpoint is a free Claude proxy for the entire internet;
//  - the body must be a small image.

import Anthropic from "@anthropic-ai/sdk";

const MAX_BYTES = 1_500_000;
const MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ── the token ──────────────────────────────────────────────────────────────
// Google publishes the signing keys as JWK, which WebCrypto imports directly —
// the x509 endpoint would mean parsing certificates by hand.
const JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

let jwks = { at: 0, keys: null };

async function signingKeys() {
  // Keys rotate on the order of days. An hour of cache keeps all but the first
  // request of each isolate off the network.
  if (jwks.keys && Date.now() - jwks.at < 3_600_000) return jwks.keys;
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new HttpError(503, "cannot reach google signing keys");
  const body = await res.json();
  jwks = { at: Date.now(), keys: body.keys || [] };
  return jwks.keys;
}

const b64url = (s) => {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(pad + "=".repeat((4 - (pad.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const b64urlJSON = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));

async function verify(authorization, env) {
  const token = /^Bearer (.+)$/.exec(String(authorization || ""))?.[1];
  if (!token) throw new HttpError(401, "missing token");

  const [h, p, s] = token.split(".");
  if (!h || !p || !s) throw new HttpError(401, "malformed token");

  let header, claims;
  try {
    header = b64urlJSON(h);
    claims = b64urlJSON(p);
  } catch {
    throw new HttpError(401, "malformed token");
  }

  const jwk = (await signingKeys()).find((k) => k.kid === header.kid);
  if (!jwk) throw new HttpError(401, "unknown signing key");

  const algo = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("jwk", jwk, algo, false, ["verify"]);
  const ok = await crypto.subtle.verify(
    algo, key, b64url(s), new TextEncoder().encode(`${h}.${p}`),
  );
  if (!ok) throw new HttpError(401, "bad signature");

  // A valid signature only proves Google issued it. These prove it was issued
  // for this project, to this user, and recently.
  const project = env.FIREBASE_PROJECT_ID;
  const now = Math.floor(Date.now() / 1000);
  if (claims.aud !== project) throw new HttpError(401, "wrong audience");
  if (claims.iss !== `https://securetoken.google.com/${project}`) {
    throw new HttpError(401, "wrong issuer");
  }
  if (!claims.sub) throw new HttpError(401, "no subject");
  if (!(claims.exp > now)) throw new HttpError(401, "expired token");
  if (claims.iat > now + 60) throw new HttpError(401, "token from the future");
  if (claims.email_verified !== true) throw new HttpError(403, "email not verified");

  const email = String(claims.email || "").toLowerCase();
  const allowed = String(env.ALLOWED_EMAILS || "")
    .split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(email)) throw new HttpError(403, "email not allowed");

  return email;
}

// ── the reading ────────────────────────────────────────────────────────────

const SYSTEM = `You read photographs of shop receipts from Palestine and Israel. They are
thermal-printed, usually in Hebrew or Arabic, often creased, curled, dim or
photographed at an angle.

Report only what is actually printed:

- total: the final amount paid. This is the grand total — סה"כ / סה"כ לתשלום /
  לתשלום / المجموع / الإجمالي / المبلغ المستحق. It is NOT the subtotal before
  VAT, NOT the VAT line (מע"מ), NOT the cash tendered or the change given
  (עודף), and NOT any single line item. On a card slip it is the charged
  amount. A plain number: no currency sign, decimal point, no thousands
  separator.
- date: the purchase date as YYYY-MM-DD. Receipts here print day first
  (DD/MM/YYYY or DD.MM.YY) — read 03/11/2026 as 2026-11-03, never as March.
  A two-digit year 00-79 means 20xx.
- merchant: the shop's name as printed at the top, one to four words. Not its
  address, phone number, tax id or slogan.
- currency: the ISO code. ILS for ₪ / ש"ח / شيكل, USD for $ / دولار,
  JOD for دينار, EUR for €. ILS when nothing is marked.

Return null for any field you cannot actually read, and null for total if the
image is not a receipt, is too blurred to read, or shows several receipts at
once. A wrong number is far worse than no number — it is filed into a household
budget and nobody notices. Never infer, complete or guess a figure.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["total", "date", "merchant", "currency"],
  properties: {
    total: {
      anyOf: [{ type: "number" }, { type: "null" }],
      description: "Final amount paid, or null if unreadable.",
    },
    date: {
      anyOf: [{ type: "string" }, { type: "null" }],
      description: "Purchase date as YYYY-MM-DD, or null.",
    },
    merchant: {
      anyOf: [{ type: "string" }, { type: "null" }],
      description: "Shop name as printed, or null.",
    },
    currency: {
      anyOf: [{ type: "string" }, { type: "null" }],
      description: "ISO 4217 code, e.g. ILS.",
    },
  },
};

async function extract(bytes, mime, env) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });

  // No `thinking`: the answer is four fields copied off a picture, the output
  // is schema-constrained anyway, and he is standing at the till waiting for
  // the form to fill. Latency is the feature here.
  const message = await client.messages.create({
    model: "claude-opus-4-8",
    max_tokens: 512,
    system: SYSTEM,
    output_config: { format: { type: "json_schema", schema: SCHEMA } },
    messages: [{
      role: "user",
      content: [
        {
          type: "image",
          source: { type: "base64", media_type: mime, data: toBase64(bytes) },
        },
        { type: "text", text: "Read this receipt." },
      ],
    }],
  });

  if (message.stop_reason === "refusal") throw new HttpError(422, "declined");

  const text = message.content.find((b) => b.type === "text")?.text;
  if (!text) throw new HttpError(502, "empty reading");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(502, "unparseable reading");
  }
}

/** Base64 in chunks — spreading a 400KB array into one call blows the stack. */
function toBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(out);
}

// ── the endpoint ───────────────────────────────────────────────────────────

function cors(env, request) {
  const allowed = String(env.ALLOWED_ORIGINS || "")
    .split(",").map((x) => x.trim()).filter(Boolean);
  const origin = request.headers.get("origin") || "";
  // Echo only an origin we know. `*` would still be safe — the token is the
  // real gate — but it invites someone else's page to spend the budget.
  if (!allowed.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

const json = (body, status, headers) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });

export default {
  async fetch(request, env) {
    const headers = cors(env, request);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return json({ error: "use POST" }, 405, headers);

    try {
      for (const k of ["ANTHROPIC_API_KEY", "FIREBASE_PROJECT_ID", "ALLOWED_EMAILS"]) {
        if (!env[k]) throw new HttpError(500, `worker misconfigured: ${k} is not set`);
      }

      await verify(request.headers.get("authorization"), env);

      const mime = (request.headers.get("content-type") || "").split(";")[0].trim();
      if (!MIMES.has(mime)) throw new HttpError(415, "send a jpeg, png or webp");

      const declared = Number(request.headers.get("content-length"));
      if (declared > MAX_BYTES) throw new HttpError(413, "image too large");

      const bytes = new Uint8Array(await request.arrayBuffer());
      if (!bytes.length) throw new HttpError(400, "empty body");
      // The header is a claim; this is the measurement.
      if (bytes.length > MAX_BYTES) throw new HttpError(413, "image too large");

      return json(await extract(bytes, mime, env), 200, headers);
    } catch (err) {
      if (err instanceof HttpError) {
        if (err.status >= 500) console.error(err.message);
        return json({ error: err.message }, err.status, headers);
      }
      // An Anthropic SDK error carries its own status; pass 429 and 5xx through
      // so the app can tell "busy, retry" from "broken".
      const status = Number(err?.status);
      console.error("receipt read failed", err?.message || err);
      return json(
        { error: "reading failed" },
        status === 429 || (status >= 500 && status <= 599) ? status : 502,
        headers,
      );
    }
  },
};
