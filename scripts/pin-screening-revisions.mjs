// Railway build only. A pin identifies a revision, never an access decision.
// No tokens, visitor data, branch names or lists are written into the image.
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const sources = [
  ["X4BNet/lists_vpn", "output/vpn"],
  ["fschaefer/tor-exits", "meta.json"],
];

export async function collectPins(request = fetch) {
  const checkedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const entries = await Promise.all(sources.map(async ([repository, path]) => {
      const url = "https://api.github.com/repos/" + repository
        + "/commits?path=" + encodeURIComponent(path) + "&per_page=1";
      const response = await request(url, {
        signal: controller.signal, credentials: "omit", redirect: "error", cache: "no-store",
        headers: { "User-Agent": "AlphaTraders-list-refresh/1" },
      });
      if (response.status !== 200 || !response.body) throw Error();
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let remaining = 65536, body = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          remaining -= value.byteLength;
          if (remaining < 0) throw Error();
          body += decoder.decode(value, { stream: true });
        }
      } finally { reader.releaseLock(); }
      const data = JSON.parse(body + decoder.decode());
      const sha = data?.[0]?.sha;
      const date = Date.parse(data?.[0]?.commit?.committer?.date);
      if (!Array.isArray(data) || data.length !== 1 || typeof sha !== "string"
          || !/^[0-9a-f]{40}$/.test(sha) || !Number.isSafeInteger(date)
          || date > checkedAt || checkedAt - date >= 86_400_000) throw Error();
      return [repository, { sha, date, checkedAt }];
    }));
    return Object.fromEntries(entries);
  } catch {
    // Missing pins leave the normal runtime verification path unchanged.
    return {};
  } finally { clearTimeout(timer); controller.abort(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pins = await collectPins();
  await writeFile(new URL("../src/lib/screening-build-pins.json", import.meta.url), JSON.stringify(pins));
  console.info("screening_build_pins", Object.keys(pins).length === 2 ? "available" : "unavailable");
}
