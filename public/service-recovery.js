// Maintenance documents are only served for navigations, never for submissions.
(() => {
  let delay = 10_000;
  let timer;
  let pending;
  const direct = location.pathname === "/maintenance";
  const lang = document.documentElement.lang;
  const home = lang === "he" ? "/he/start" : lang === "ar" ? "/ar" : "/en";
  if (direct) {
    for (const link of document.links) link.href = home;
  }
  function readyToReturn() {
    // A different replica can pass the probe while this one is still in
    // maintenance. Bound repeat navigations without storing a private URL.
    try {
      const key = "alpha-maintenance-reload";
      const last = Number(sessionStorage.getItem(key));
      if (last > 0 && Date.now() - last < 60_000) return false;
      sessionStorage.setItem(key, String(Date.now()));
      return true;
    } catch {
      // Manual links remain usable when storage is disabled.
      return false;
    }
  }
  function schedule() {
    clearTimeout(timer);
    if (!pending && !document.hidden && navigator.onLine !== false) {
      timer = setTimeout(check, delay + Math.random() * 3_000);
    }
  }
  async function check() {
    if (pending || document.hidden || navigator.onLine === false) return;
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch("/api/health", {
        cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal,
      });
      const data = response.status === 200 ? await response.json() : null;
      if (!controller.signal.aborted && !document.hidden && data?.status === "ok"
        && data.checks?.database === "ok" && readyToReturn()) {
        if (direct) location.replace(home);
        else location.reload();
        return;
      }
    } catch {
      // Offline, timed out and non-JSON responses cannot confirm recovery.
    } finally {
      clearTimeout(timeout);
      pending = undefined;
    }
    delay = Math.min(delay * 2, 60_000);
    schedule();
  }
  addEventListener("pagehide", () => { clearTimeout(timer); pending?.abort(); });
  addEventListener("pageshow", schedule);
  addEventListener("online", schedule);
  document.addEventListener("visibilitychange", schedule);
  schedule();
})();
