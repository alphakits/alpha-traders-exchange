import { readFile } from "node:fs/promises";
import { hydratePublicStaticAssets, MEDIA_REVISION } from "./hydrate-public-media.mjs";

const manifest = JSON.parse(await readFile(new URL("./public-static-assets.json", import.meta.url), "utf8"));
if (manifest.revision !== MEDIA_REVISION) throw new Error("Static assets revision mismatch");
hydratePublicStaticAssets({ assets: manifest.assets })
  .then(result => console.log(JSON.stringify({ status: "PUBLIC_STATIC_ASSETS_VERIFIED", ...result })))
  .catch(error => { console.error(error.message); process.exitCode = 1; });

