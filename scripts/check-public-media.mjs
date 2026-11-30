import { open, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function assertHydratedPublicAssets(root = path.resolve("public")) {
  const pointers = [];
  let checkedFiles = 0;
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) { await visit(file); continue; }
      if (!entry.isFile()) continue;
      const handle = await open(file, "r");
      try {
        const header = Buffer.alloc(128);
        const { bytesRead } = await handle.read(header, 0, header.length, 0);
        if (header.subarray(0, bytesRead).toString("utf8").startsWith("version https://git-lfs.github.com/spec/v1")) {
          pointers.push(path.relative(root, file).replaceAll("\\", "/"));
        }
        checkedFiles++;
      } finally { await handle.close(); }
    }
  }
  await visit(root);
  if (pointers.length) throw new Error("Unresolved Git LFS public assets: " + pointers.sort().join(", "));
  return { checkedFiles };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assertHydratedPublicAssets().then(result => console.log(JSON.stringify({ status: "PUBLIC_ASSETS_HYDRATED", ...result })))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
