import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// Testing on a real phone means serving over the LAN, and the mic needs a
// secure context — Chrome answers `not-allowed` to SpeechRecognition on a plain
// http origin, so dictation cannot be tried at all without this. Drop a
// self-signed pair in .certs/ and `npm run dev -- --host` goes https; with no
// certs present nothing changes.
//
//   openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 365 \
//     -keyout .certs/key.pem -out .certs/cert.pem -subj "/CN=bayt-budget-dev" \
//     -addext "subjectAltName=IP:<your-lan-ip>,IP:127.0.0.1,DNS:localhost"
const cert = (name) => fileURLToPath(new URL(`.certs/${name}.pem`, import.meta.url));
const devHttps = existsSync(cert("key")) && existsSync(cert("cert"))
  ? { key: readFileSync(cert("key")), cert: readFileSync(cert("cert")) }
  : undefined;

export default defineConfig({
  server: { https: devHttps },
  build: {
    rollupOptions: {
      output: {
        // Firebase is most of the bundle and changes rarely — keep it in its own
        // chunk so editing the app doesn't bust its cache entry.
        manualChunks: {
          firebase: ["firebase/app", "firebase/auth", "firebase/firestore"],
        },
      },
    },
  },
  plugins: [
    VitePWA({
      registerType: "autoUpdate",
      // Registered by hand in src/sw-update.js — the generated snippet only
      // calls register(), so a new deploy never reloads the open page.
      injectRegister: null,
      includeAssets: ["favicon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "ميزانية البيت",
        short_name: "الميزانية",
        description: "إدارة مصروف البيت — عليّ، بحوّش، إلي",
        lang: "ar",
        dir: "rtl",
        start_url: "/",
        display: "standalone",
        background_color: "#13272C",
        theme_color: "#13272C",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          // Separate artwork, not the same file reused: Android crops ~20% off
          // a maskable icon, which would clip the scale's pans.
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        // iOS fetches startup images itself when the app is added to the home
        // screen; precaching 260KB of them would only bloat the service worker.
        globIgnores: ["**/splash-*.png"],
        // Firestore and Google auth must always hit the network — never serve them
        // from the service worker cache, or sign-in and sync break silently.
        navigateFallbackDenylist: [/^\/__\/auth/],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/(firestore|identitytoolkit|securetoken)\.googleapis\.com\//,
            handler: "NetworkOnly",
          },
        ],
      },
    }),
  ],
});
