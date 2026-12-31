import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import timers from "node:timers/promises";
import { fileURLToPath } from "node:url";

// Immutable production release. Every downloaded byte is verified before use.
export const MEDIA_REVISION = "ff07c63bf74e6390343e9fd0214964cdb381200e";
export const MEDIA_ASSETS = [
  { path: "files/founder/alpha-traders-founder-introduction.mp4", bytes: 117597727, sha256: "9750f5eecdb93fe15fb01f10d5d09f1c707d331469e40d6e113bef5f8a0d8d00" },
  { path: "files/course/lesson-6-full-strategy-timeframe.mp4", bytes: 596331022, sha256: "c5275abdf46a2a1c6d8000c00547903783f4bf74633bb7ef760668bb4a73b593" },
  { path: "files/course/lesson-5-chart-pattern-rsi.mp4", bytes: 559291832, sha256: "647d9906f896f089d826c7b47aff8436c83a4a26771f2584afdac930e20e80c3" },
  { path: "files/course/lesson-4-support-resistance.mp4", bytes: 201464495, sha256: "2d4b96b2de38257ffd3a721a4c1ec18ed9c24420874b4bce03ecdfc0567676ce" },
  { path: "files/course/lesson-3-trendline.mp4", bytes: 231395228, sha256: "2a64b12cad8839ba1d2260096bf77e72326452e8b9d88b1b83f27f944d4318b8" },
  { path: "files/course/lesson-2-candles.mp4", bytes: 303491578, sha256: "3d8f286f542d960b8a4181a5cf7d4d27a20f0be83882870bf29c05fb8133d8e5" },
];
const MEDIA_BASE = "https://media.githubusercontent.com/media/alphakits/alpha-traders-exchange/" + MEDIA_REVISION + "/public/";

function targetFor(root, asset) {
  if (!/^files\/(?:course|founder)\/[a-z0-9-]+\.mp4$/.test(asset.path) ||
      !Number.isSafeInteger(asset.bytes) || asset.bytes <= 0 ||
      !/^[a-f0-9]{64}$/.test(asset.sha256)) throw new Error("Invalid media manifest entry");
  return path.join(root, ...asset.path.split("/"));
}

async function fileDigest(file) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

async function existingAsset(file, asset) {
  let info;
  try { info = await stat(file); } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  if (!info.isFile()) throw new Error("Unexpected media asset type: " + asset.path);
  if (info.size === asset.bytes) {
    if (await fileDigest(file) !== asset.sha256) throw new Error("Existing media checksum mismatch: " + asset.path);
    return true;
  }
  // Git source archives can contain the original LFS pointer instead of bytes.
  if (info.size < 1024) {
    const handle = await open(file, "r");
    try {
      const pointer = await handle.readFile("utf8");
      const expected = "version https://git-lfs.github.com/spec/v1\noid sha256:" + asset.sha256 + "\nsize " + asset.bytes + "\n";
      if (pointer.replaceAll("\r\n", "\n") === expected) return false;
    } finally { await handle.close(); }
  }
  throw new Error("Unexpected existing media bytes: " + asset.path);
}

async function hydrateAssets({ root = path.resolve("public"), assets = MEDIA_ASSETS, fetchImpl = fetch, resolveUrl = asset => MEDIA_BASE + asset.path, resolveTarget = targetFor } = {}) {
  let downloaded = 0;
  let verified = 0;
  for (const asset of assets) {
    const file = resolveTarget(root, asset);
    if (await existingAsset(file, asset)) { verified++; continue; }
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = file + ".download-" + randomUUID();
    try {
      const response = await fetchImpl(resolveUrl(asset), {
        headers: { "accept-encoding": "identity" }, redirect: "error", signal: AbortSignal.timeout(15 * 60 * 1000),
      });
      if (!response.ok || response.status !== 200 || !response.body) {
        await response.body?.cancel();
        throw new Error(`Media download failed: ${asset.path} (HTTP ${response.status})`);
      }
      const reportedLength = response.headers.get("content-length");
      if (reportedLength !== null && Number(reportedLength) !== asset.bytes) throw new Error("Media content length mismatch: " + asset.path);
      let bytes = 0;
      const digest = createHash("sha256");
      const checker = new Transform({
        transform(chunk, encoding, callback) {
          bytes += chunk.length;
          if (bytes > asset.bytes) { callback(new Error("Media exceeds expected size: " + asset.path)); return; }
          digest.update(chunk);
          callback(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(response.body), checker, createWriteStream(temporary, { flags: "wx" }));
      if (bytes !== asset.bytes) throw new Error("Media size mismatch: " + asset.path);
      if (digest.digest("hex") !== asset.sha256) throw new Error("Media checksum mismatch: " + asset.path);
      await rename(temporary, file);
      downloaded++;
      verified++;
    } finally { await rm(temporary, { force: true }); }
  }
  return { revision: MEDIA_REVISION, verified, downloaded };
}


export function hydratePublicMedia(options = {}) {
  return hydrateAssets(options);
}

function staticTargetFor(root, asset) {
  if (typeof asset.path !== "string" || !asset.path.split("/").every((part, index, parts) =>
      /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(part) || (index === 0 && part === ".well-known") || (index === parts.length - 1 && part === ".gitkeep")) ||
      !Number.isSafeInteger(asset.bytes) || asset.bytes < 0 ||
      !/^[a-f0-9]{64}$/.test(asset.sha256)) throw new Error("Invalid static asset manifest entry");
  return path.join(root, ...asset.path.split("/"));
}

const TRANSIENT_STATIC_STATUSES = new Set([408, 429, 502, 503, 504]);

async function fetchStaticAsset(fetchImpl, file, url, options) {
  // Share the original per-file deadline across all requests and waits. Only
  // retry before streaming starts, never a partial or unverified download.
  for (const backoff of [250, 1_000]) {
    const response = await fetchImpl(url, options);
    if (!TRANSIENT_STATIC_STATUSES.has(response.status)) return response;
    const cooldown = response.headers.get("retry-after");
    // Stop rather than shorten a long cooldown or guess an absolute date.
    if (cooldown !== null && (!/^\d+$/.test(cooldown) || Number(cooldown) > 5)) return response;
    const delay = Math.max(backoff, Number(cooldown ?? 0) * 1_000);
    await response.body?.cancel();
    console.warn(`Retrying static asset: ${file} (HTTP ${response.status}, ${delay} ms)`);
    await timers.setTimeout(delay, undefined, { signal: options.signal });
  }
  return fetchImpl(url, options);
}

export async function hydratePublicStaticAssets({ root = path.resolve("public"), assets, fetchImpl = fetch } = {}) {
  if (!Array.isArray(assets) || !assets.length || assets.length > 500 ||
      new Set(assets.map(asset => asset.path)).size !== assets.length) throw new Error("Invalid static asset manifest");
  // Validate the entire fixed manifest before opening files or making requests.
  for (const asset of assets) staticTargetFor(root, asset);
  let verified = 0;
  let downloaded = 0;
  for (let offset = 0; offset < assets.length; offset += 8) {
    const results = await Promise.all(assets.slice(offset, offset + 8).map(asset => hydrateAssets({
      root, assets: [asset], resolveTarget: staticTargetFor,
      fetchImpl: (url, options) => fetchStaticAsset(fetchImpl, asset.path, url, options),
      resolveUrl: item => "https://raw.githubusercontent.com/alphakits/alpha-traders-exchange/" +
        MEDIA_REVISION + "/public/" + item.path.split("/").map(encodeURIComponent).join("/"),
    })));
    for (const result of results) { verified += result.verified; downloaded += result.downloaded; }
  }
  return { revision: MEDIA_REVISION, verified, downloaded };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  hydratePublicMedia().then(result => console.log(JSON.stringify({ status: "PUBLIC_MEDIA_VERIFIED", ...result })))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}

