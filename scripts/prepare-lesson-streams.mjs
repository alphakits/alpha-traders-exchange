// Only run against the disposable image's verified media layer. Source files
// in release storage never change. The runtime doesn't need FFmpeg.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, openSync, readSync, closeSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { MEDIA_ASSETS } from "./hydrate-public-media.mjs";

async function digest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

const tracks = ["-map", "0:v:0", "-map", "0:a:0", "-c", "copy"];
function ffmpeg(file, args) {
  return execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-xerror", "-i", file, ...tracks, ...args],
    { encoding: "utf8", timeout: 180000 });
}

function payloadHashes(file) {
  return ffmpeg(file, ["-f", "streamhash", "-hash", "sha256", "-"]);
}

function checkLayout(file) {
  const head = Buffer.alloc(128);
  const fd = openSync(file, "r");
  try { readSync(fd, head); } finally { closeSync(fd); }
  const next = head.readUInt32BE(0);
  if (head.toString("ascii", 4, 8) !== "ftyp" || head.toString("ascii", next + 4, next + 8) !== "moov") {
    throw new Error("Missing front MP4 index: " + file);
  }
  // Compare byte offsets for corresponding audio/video throughout the file.
  const packets = execFileSync("ffprobe", ["-v", "error", "-show_entries", "packet=stream_index,dts_time,pos",
    "-of", "csv=p=0", file], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 120000 });
  const offsets = [new Map(), new Map()];
  for (const packet of packets.split("\n")) {
    const [track, time, offset] = packet.split(",", 3).map(Number);
    if (!Number.isFinite(time) || time < 0 || !Number.isFinite(offset)) continue;
    const second = Math.floor(time);
    if (!offsets[track].has(second)) offsets[track].set(second, offset);
  }
  let maxGap = 0;
  for (const [second, video] of offsets[0]) {
    const audio = offsets[1].get(second);
    if (audio === undefined) throw new Error("Missing audio at " + second + " in " + file);
    maxGap = Math.max(maxGap, Math.abs(video - audio));
  }
  if (!offsets[0].size || maxGap > 2 * 1024 * 1024) throw new Error("Poor track interleaving: " + file);
  return maxGap;
}

const streams = {};
for (const asset of MEDIA_ASSETS.filter(item => item.path.startsWith("files/course/"))) {
  const source = path.join("public", asset.path);
  if (await digest(source) !== asset.sha256) throw new Error("Unverified input: " + source);
  const tmp = source + ".stream.mp4";
  try {
    ffmpeg(source, ["-movflags", "+faststart", "-n", tmp]);
    const hashes = payloadHashes(source);
    if (!hashes.trim() || hashes !== payloadHashes(tmp)) throw new Error("Media changed: " + source);
    const maxGap = checkLayout(tmp);
    const revision = (await digest(tmp)).slice(0, 16);
    await rename(tmp, source);
    streams["/" + path.basename(source)] = "/" + asset.path + "?stream=" + revision;
    console.log(JSON.stringify({ lesson: asset.path, revision, maxGap }));
  } finally {
    await rm(tmp, { force: true });
  }
}
await writeFile("lesson-streams.json", JSON.stringify(streams, null, 2) + "\n");
