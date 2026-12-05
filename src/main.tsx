import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";

/**
 * Remove service workers and CacheStorage left by older PWA versions.
 * AfuMail now runs as a regular online web app.
 */
const removeLegacyPwa = async () => {
  try {
    const registrations = "serviceWorker" in navigator
      ? await navigator.serviceWorker.getRegistrations()
      : [];
    const cacheKeys = "caches" in window ? await caches.keys() : [];
    const hadLegacyPwa = registrations.length > 0 || cacheKeys.length > 0;

    await Promise.all(registrations.map((registration) => registration.unregister()));
    await Promise.all(cacheKeys.map((key) => caches.delete(key)));

    if (hadLegacyPwa && sessionStorage.getItem("afumail-pwa-cleanup-reloaded") !== "1") {
      sessionStorage.setItem("afumail-pwa-cleanup-reloaded", "1");
      window.location.reload();
      return;
    }
    sessionStorage.removeItem("afumail-pwa-cleanup-reloaded");
  } catch (error) {
    console.warn("Could not fully clear legacy PWA storage:", error);
  }
};

await removeLegacyPwa();

window.addEventListener("error", (event) => {
  const target = event.target as HTMLScriptElement | null;
  const message = event.message || "";
  const isChunkFailure =
    target?.tagName === "SCRIPT" &&
    (target.src.includes("/assets/") || target.src.includes(".js"));

  if (isChunkFailure || /Failed to fetch dynamically imported module|Importing a module script failed/i.test(message)) {
    void recoverFromChunkLoadError();
  }
}, true);

window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  const message = reason instanceof Error ? reason.message : String(reason ?? "");

  if (/Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk [\w-]+ failed/i.test(message)) {
    event.preventDefault();
    void recoverFromChunkLoadError();
  }
});

createRoot(document.getElementById("root")!).render(<App />);
