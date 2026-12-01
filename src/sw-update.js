// Service-worker registration with an actual update path.
//
// The generated registerSW.js only calls register(). With skipWaiting +
// clientsClaim a new worker takes control immediately, but the page is still
// running the *old* bundle in memory — so a freshly deployed version stays
// invisible until the user happens to hard-reload. This reloads once, on the
// controller handover, and keeps checking while an installed app stays open.

export function registerUpdates() {
  if (!("serviceWorker" in navigator)) return;

  // On a first-ever install there is no controller yet, and the handover is
  // not an update — reloading there would just flash the app for no reason.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });

  navigator.serviceWorker
    .register("/sw.js", { scope: "/" })
    .then((reg) => {
      const check = () => reg.update().catch(() => {});
      // An installed app can stay open for days without a navigation.
      setInterval(check, 30 * 60 * 1000);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) check();
      });
      window.addEventListener("online", check);
    })
    .catch((err) => console.warn("service worker registration failed", err));
}
