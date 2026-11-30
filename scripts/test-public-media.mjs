import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { assertHydratedPublicAssets } from "./check-public-media.mjs";

test("media packaging rejects unresolved LFS pointers and accepts hydrated bytes", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "alpha-public-media-"));
  try {
    await mkdir(path.join(root, "nested"));
    await writeFile(path.join(root, "nested", "video.mp4"), "version https://git-lfs.github.com/spec/v1\noid sha256:" + "0".repeat(64) + "\nsize 2000000\n");
    await writeFile(path.join(root, "icon.svg"), "<svg></svg>");
    await assert.rejects(assertHydratedPublicAssets(root), /Unresolved Git LFS public assets: nested\/video.mp4/);
    await writeFile(path.join(root, "nested", "video.mp4"), Buffer.concat([Buffer.from("\x00\x00\x00\x18ftypmp42"), Buffer.alloc(2_000_000)]));
    assert.deepEqual(await assertHydratedPublicAssets(root), { checkedFiles: 2 });
  } finally { await rm(root, { recursive: true, force: true }); }
});
