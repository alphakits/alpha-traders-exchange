import { spawn } from "node:child_process";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const portIndex = process.argv.indexOf("--port");
const port = portIndex < 0 ? 3221 : Number(process.argv[portIndex + 1]);
const build = process.argv.includes("--build");
const npmEntry = process.env.npm_execpath;
if (build && !npmEntry) throw new Error("Run the isolated build through npm exec so the repository build script is used.");
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid local test port.");
const envFiles = (await readdir(root)).filter(name => /^\.env(?:\.|$)/.test(name) && name !== ".env.example");
if (envFiles.length) throw new Error("The offline Trade Room requires a checkout without .env files.");
const runtime = await mkdtemp(path.join(tmpdir(), "alpha-smart-trade-room-"));
const osKeys = new Set(["path", "systemroot", "windir", "comspec", "pathext", "userprofile", "appdata", "localappdata", "number_of_processors", "processor_architecture"]);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => osKeys.has(key.toLowerCase())));
const guard = path.join(root, "scripts", "usdt-request-offline-network.cjs").replaceAll("\\", "\\\\");
Object.assign(env, {
  NODE_ENV: build ? "production" : "development",
  NODE_OPTIONS: `--require="${guard}"`,
  NEXT_TELEMETRY_DISABLED: "1",
  __NEXT_PROCESSED_ENV: "1",
  NEXT_FONT_GOOGLE_MOCKED_RESPONSES: path.join(root, "scripts", "usdt-request-offline-fonts.cjs"),
  TEMP: runtime, TMP: runtime, TMPDIR: runtime,
  ALPHA_USDT_OFFLINE_PREVIEW: "1",
  ALPHA_E2E_TEST_SUPPORT: "1",
  ALPHA_E2E_LOOPBACK_ONLY: "1",
  ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY: "1",
  ALPHA_USDT_REQUEST_EMAIL_DELIVERY_ENABLED: "0",
  ALPHA_EXCHANGE_TWILIO_SEND_ENABLED: "false",
  ALPHA_EXCHANGE_TWILIO_OTP_SEND_ENABLED: "false",
  ALPHA_FX_REFERENCE_URL: "https://usdt-offline.invalid/quote",
  ALPHA_EXCHANGE_CARDLESS_CREDENTIAL_SECRET: "smart-trade-room-synthetic-test-data-only",
  NEXT_PUBLIC_SITE_URL: `http://localhost:${port}`,
  NEXT_PUBLIC_APP_URL: `http://localhost:${port}`,
});
console.log(`Isolated Trade Room runtime: ${runtime}`);
const child = spawn(process.execPath, build
  ? [npmEntry, "run", "build"]
  : [path.join(root, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "-p", String(port)],
{ cwd: root, env, stdio: "inherit", windowsHide: true });
child.on("error", error => { console.error(error); process.exitCode = 1; });
child.on("exit", code => { process.exitCode = code ?? 1; });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { child.kill(signal); });
