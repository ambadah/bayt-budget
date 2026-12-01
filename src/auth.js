import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  onAuthStateChanged,
  signOut,
} from "firebase/auth";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { auth, authReady, db, HOUSEHOLD_ID, ALLOWED_EMAILS } from "./firebase.js";

const provider = new GoogleAuthProvider();
// Always show the account chooser, so the two of you can pick the right account
// on a shared device instead of being silently signed in as whoever was last.
provider.setCustomParameters({ prompt: "select_account" });

// A redirect sign-in leaves the page entirely, so there is no promise left to
// catch if it fails. Leave a note to ourselves instead, and read it on the way
// back: flag still set + still signed out = the round trip silently dropped us.
const PENDING_KEY = "bayt:redirect-pending";
const setPending = () => { try { sessionStorage.setItem(PENDING_KEY, "1"); } catch {} };
export const clearPending = () => { try { sessionStorage.removeItem(PENDING_KEY); } catch {} };
export const wasPending = () => {
  try { return sessionStorage.getItem(PENDING_KEY) === "1"; } catch { return false; }
};

const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const isStandalone = () =>
  window.navigator.standalone === true ||
  window.matchMedia?.("(display-mode: standalone)").matches === true;

function startRedirect() {
  setPending();
  return signInWithRedirect(auth, provider);
}

/**
 * Popup first, everywhere.
 *
 * The redirect flow is unusable inside a home-screen web app on iOS: Google's
 * sign-in page is out of scope, so iOS hands the navigation to the default
 * browser. Sign-in then succeeds *in that browser*, which has its own separate
 * storage, and the installed app never learns about it — it just sits on the
 * login screen forever. The popup keeps the whole exchange inside the app.
 */
export async function signIn() {
  await authReady;
  try {
    return await signInWithPopup(auth, provider);
  } catch (err) {
    const recoverable =
      err?.code === "auth/popup-blocked" ||
      err?.code === "auth/popup-closed-by-user" ||
      err?.code === "auth/cancelled-popup-request" ||
      err?.code === "auth/operation-not-supported-in-this-environment";
    if (!recoverable) throw err;

    // Falling back to redirect here would strand an installed iOS app in the
    // exact dead end described above, so say so instead of looking broken.
    if (isIOS() && isStandalone()) {
      const e = new Error(
        "ما قدرنا نفتح نافذة الدخول داخل التطبيق. افتح الموقع من سفاري مباشرة، " +
        "سجّل دخولك، وبعدها ارجع ثبّته على الشاشة الرئيسية.",
      );
      e.code = "auth/ios-standalone-popup-failed";
      throw e;
    }
    return startRedirect();
  }
}

export const signOutNow = () => signOut(auth);

/** Resolves once any pending redirect sign-in has been consumed. */
export async function consumeRedirect() {
  await authReady;
  try {
    const res = await getRedirectResult(auth);
    if (res?.user) clearPending();
    return { user: res?.user || null, error: null };
  } catch (err) {
    console.error("redirect sign-in failed", err);
    clearPending();
    return { user: null, error: err };
  }
}

/** Plain-Arabic explanation for the auth error codes worth distinguishing. */
export function authErrorText(err) {
  switch (err?.code) {
    case "auth/operation-not-allowed":
      return "تسجيل الدخول بـ Google مش مفعّل على المشروع.";
    case "auth/unauthorized-domain":
      return "هذا الدومين مش مصرّح له بتسجيل الدخول. أضفه في Authentication ← Settings ← Authorized domains.";
    case "auth/network-request-failed":
      return "ما في اتصال بالنت. تأكد من الشبكة وجرّب كمان مرة.";
    case "auth/popup-blocked":
      return "المتصفّح حظر النافذة المنبثقة. اسمح بها أو جرّب كمان مرة.";
    case "auth/web-storage-unsupported":
      return "المتصفّح مانع تخزين المواقع. اطفي وضع التصفّح الخفي أو اسمح بالكوكيز.";
    case "auth/ios-standalone-popup-failed":
      return err.message;
    default:
      return err?.message || "ما زبط الدخول.";
  }
}

export class NotInvitedError extends Error {
  constructor(email) {
    super(`الحساب ${email} غير مدعو لهذا البيت.`);
    this.name = "NotInvitedError";
    this.email = email;
  }
}

/**
 * Make sure the household exists and that this user is registered as a member.
 * The security rules allow self-registration only for invited emails, so a
 * stranger who signs in cannot read or write anything.
 */
export async function joinHousehold(user) {
  const email = (user.email || "").toLowerCase();

  // The invite list on the household document is the single source of truth —
  // deliberately NOT the VITE_ALLOWED_EMAILS build constant. Members invite each
  // other from inside the app, and a client that pre-rejected against its own
  // build-time list would turn away someone who was invited after it was built.
  // VITE_ALLOWED_EMAILS only seeds the list when the household is first created.
  const hRef = doc(db, "households", HOUSEHOLD_ID);

  // On the very first run the household document does not exist yet, and the
  // read rule has to dereference it to check the invite list — so Firestore
  // denies the read rather than returning an empty snapshot. Treat a denial
  // here as "not created yet" and try to create it; the create rule only lets
  // you make a household you put yourself in, and it fails if one already
  // exists, so this cannot trample someone else's data.
  let exists = false;
  try {
    exists = (await getDoc(hRef)).exists();
  } catch (err) {
    if (err?.code !== "permission-denied") throw err;
  }

  if (!exists) {
    const invited = ALLOWED_EMAILS.length ? ALLOWED_EMAILS : [email];
    try {
      await setDoc(hRef, {
        invitedEmails: invited,
        base: "ILS",
        fx: "USD",
        month: null,
        carryBase: 0,
        carryFx: 0,
        createdAt: serverTimestamp(),
        createdBy: user.uid,
      });
    } catch (err) {
      // The household exists and you are not on its invite list.
      if (err?.code === "permission-denied") throw new NotInvitedError(email);
      throw err;
    }
  }

  const mRef = doc(db, "households", HOUSEHOLD_ID, "members", user.uid);
  let member = false;
  try {
    member = (await getDoc(mRef)).exists();
  } catch (err) {
    if (err?.code !== "permission-denied") throw err;
  }

  if (!member) {
    try {
      await setDoc(mRef, {
        email,
        name: user.displayName || email.split("@")[0],
        joinedAt: serverTimestamp(),
      });
    } catch (err) {
      // Self-registration is only permitted for emails on the invite list, so a
      // denial here means exactly one thing: you have not been invited.
      if (err?.code === "permission-denied") throw new NotInvitedError(email);
      throw err;
    }
  }
  return user;
}

/** Calls back with the signed-in user, or null. */
export function watchAuth(cb) {
  authReady.then(() => onAuthStateChanged(auth, cb));
}
