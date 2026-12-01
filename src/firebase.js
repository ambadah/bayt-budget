import { initializeApp } from "firebase/app";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from "firebase/firestore";
import {
  getAuth,
  setPersistence,
  indexedDBLocalPersistence,
  browserLocalPersistence,
} from "firebase/auth";

const required = ["VITE_FB_API_KEY", "VITE_FB_AUTH_DOMAIN", "VITE_FB_PROJECT_ID", "VITE_FB_APP_ID"];
const missing = required.filter((k) => !import.meta.env[k]);
if (missing.length) {
  throw new Error(
    "ناقص إعداد Firebase في ملف .env: " + missing.join(", ") +
    "\nانسخ .env.example إلى .env واملأ القيم من إعدادات مشروعك في Firebase.",
  );
}

export const app = initializeApp({
  apiKey: import.meta.env.VITE_FB_API_KEY,
  // Serve the app from this exact domain. Two separate things both demand it:
  //
  //  1. signInWithRedirect parks its state in storage owned by authDomain's
  //     origin. If the app is served from a different origin, browsers that
  //     block third-party storage (Android Chrome, Safari) discard it and the
  //     user lands back signed out with no error at all.
  //  2. Google's OAuth client only has <project>.firebaseapp.com/__/auth/handler
  //     registered as a redirect URI. Pointing authDomain anywhere else — even
  //     the project's own .web.app — fails with redirect_uri_mismatch until you
  //     add that URI by hand in the Google Cloud console.
  //
  // Firebase Hosting serves the identical site on both <project>.web.app and
  // <project>.firebaseapp.com, so using the latter satisfies both for free.
  authDomain: import.meta.env.VITE_FB_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FB_PROJECT_ID,
  appId: import.meta.env.VITE_FB_APP_ID,
});

// Loud, early warning if the app is ever served from an origin that does not
// match authDomain — the failure mode is a silent redirect loop, which is
// miserable to diagnose from the symptoms alone.
const authHost = String(import.meta.env.VITE_FB_AUTH_DOMAIN || "");
const host = location.hostname;
const isLocal = host === "localhost" || host === "127.0.0.1";
if (!isLocal && host !== authHost) {
  console.warn(
    `[auth] الموقع مخدوم من ${host} بينما authDomain هو ${authHost}.\n` +
    `تسجيل الدخول بالتحويل رح ينكسر بصمت. افتح الموقع من https://${authHost} ` +
    `أو سجّل https://${host}/__/auth/handler بعميل OAuth في Google Cloud.`,
  );
}

// Offline-first: reads come from the local cache and writes queue until the
// network returns. persistentMultipleTabManager keeps two open tabs in step
// instead of one of them silently failing to acquire the cache lock.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

export const auth = getAuth(app);

// IndexedDB survives a browser restart, which is what keeps you signed in on the
// phone. Private-mode browsers can reject it, so fall back rather than crash.
export const authReady = setPersistence(auth, indexedDBLocalPersistence).catch(() =>
  setPersistence(auth, browserLocalPersistence),
);

export const HOUSEHOLD_ID = import.meta.env.VITE_HOUSEHOLD_ID || "bayt";

export const ALLOWED_EMAILS = String(import.meta.env.VITE_ALLOWED_EMAILS || "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
