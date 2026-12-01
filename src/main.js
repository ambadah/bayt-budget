// Self-hosted, not a CDN link: the PWA has to render correctly with no network,
// and a font request that fails offline would drop the whole UI to a fallback.
// Only the arabic + latin subsets we actually use, to keep the precache small.
import "@fontsource/ibm-plex-sans-arabic/arabic-400.css";
import "@fontsource/ibm-plex-sans-arabic/arabic-600.css";
import "@fontsource/ibm-plex-sans-arabic/arabic-700.css";
import "@fontsource/ibm-plex-sans-arabic/latin-400.css";
import "@fontsource/ibm-plex-sans-arabic/latin-600.css";
import "@fontsource/ibm-plex-sans-arabic/latin-700.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-600.css";

import "./styles.css";
import {
  watchAuth, consumeRedirect, joinHousehold, NotInvitedError,
  wasPending, clearPending, authErrorText,
} from "./auth.js";
import * as store from "./store.js";
import { render, renderError, init } from "./ui.js";
import { registerUpdates } from "./sw-update.js";

let joined = null;
let signInNote = null;

function onUser(user) {
  if (!user) {
    if (joined) { store.stop(); joined = null; }
    return render(signInNote);
  }
  signInNote = null;
  clearPending();
  if (joined === user.uid) return;

  joinHousehold(user)
    .then(() => {
      joined = user.uid;
      store.start(() => render());
      render();
    })
    .catch((err) => {
      console.error("join failed", err);
      renderError(
        err instanceof NotInvitedError
          ? `${err.message}\nاطلب من أحد أعضاء البيت يدعوك من: إعدادات ← مين يقدر يستخدم الميزانية.`
          : err?.message || "ما قدرنا نوصل لبيانات البيت.",
      );
    });
}

async function boot() {
  registerUpdates();
  init();
  render();

  // A redirect sign-in lands back here with a pending result that has to be
  // consumed before we start watching, or the first paint flashes the login screen.
  const { user, error } = await consumeRedirect();

  if (error) {
    signInNote = authErrorText(error);
  } else if (!user && wasPending()) {
    // We left for Google and came back with nothing. Almost always this is the
    // browser discarding auth state because authDomain is on a different origin
    // than the app, so say something actionable rather than failing silently.
    clearPending();
    signInNote =
      "رجعت من Google بلا تسجيل دخول. غالباً المتصفّح منع حفظ الجلسة — " +
      "تأكد إن الكوكيز مسموحة وإنك مش بوضع التصفّح الخفي، وجرّب كمان مرة.";
  }

  watchAuth(onUser);
}

boot().catch((err) => {
  console.error(err);
  renderError(err?.message || "ما قدرنا نشغّل التطبيق.");
});
