"use strict";
/* eslint-disable @typescript-eslint/no-require-imports -- This file becomes Next's CommonJS runtime config, with no TypeScript loader. */

// Copied to /app/next.config.js in the runtime image. Next's normal custom-server
// loader reads this file, so it needs neither TypeScript nor build-only plugins.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const built = JSON.parse(readFileSync(join(__dirname, ".next", "required-server-files.json"), "utf8"));
if (!built.config || typeof built.config !== "object" || built.config.distDir !== ".next"
  || built.config.output === "standalone" || built.config.output === "export") {
  throw new Error("Container requires a normal Next production build.");
}
const config = { ...built.config, experimental: { ...built.config.experimental } };
// required-server-files also contains internal defaults that are not valid
// user configuration. Let the same pinned Next release restore those defaults.
for (const key of ["configFile", "configFileName", "configOrigin", "amp", "publicRuntimeConfig", "serverRuntimeConfig", "htmlLimitedBots"]) delete config[key];
// Next serves redirects from routes-manifest.json. The build-only copy is not a user option.
delete config._originalRedirects;
// Next serializes htmlLimitedBots to the regular expression source on build.
// Rehydrate it for the custom server, which otherwise restores only the defaults.
if (typeof built.config.htmlLimitedBots === "string" && built.config.htmlLimitedBots) {
  config.htmlLimitedBots = new RegExp(built.config.htmlLimitedBots, "i");
}
delete config.experimental.trustHostHeader;
delete config.experimental.isExperimentalCompile;
module.exports = config;
