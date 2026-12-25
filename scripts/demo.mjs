#!/usr/bin/env node
// One command to run the Mallow demo against the live testnet deployment:
//
//   npm run demo
//
// 1. checks Node, installs dependencies and builds the contract clients if needed,
// 2. checks the contracts in deployments/testnet.json are live,
// 3. sets up the API's testnet keys (scripts/demo-setup.mjs): yours from .env if
//    you have them, otherwise a fresh testnet account it funds itself,
// 4. starts the API (faucet, fee relayer, event indexer) and the web app, and
//    prints the URL. Ctrl+C stops both.
//
// Uses only Node built-ins so it can run before `npm install`.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Run npm through node itself when we were started by npm (no shell needed);
// otherwise fall back to the npm on PATH.
const npmCli = process.env.npm_execpath;
const npmCmd = (args) =>
  npmCli
    ? { cmd: process.execPath, args: [npmCli, ...args], shell: false }
    : { cmd: process.platform === "win32" ? "npm.cmd" : "npm", args, shell: process.platform === "win32" };
const say = (s) => console.log(`\x1b[36m▸\x1b[0m ${s}`);
const fail = (s) => {
  console.error(`\x1b[31m✗ ${s}\x1b[0m`);
  process.exit(1);
};

// 1. Node and dependencies ----------------------------------------------------
const [maj, min] = process.versions.node.split(".").map(Number);
if (maj < 22 || (maj === 22 && min < 13)) fail(`Node 22.13 or newer is needed (you have ${process.versions.node}).`);

function run(args, label) {
  say(label);
  const c = npmCmd(args);
  const r = spawnSync(c.cmd, c.args, { cwd: root, stdio: "inherit", shell: c.shell });
  if (r.status !== 0) fail(`${label} failed`);
}
if (!existsSync(join(root, "node_modules", "@stellar", "stellar-sdk"))) {
  run(["install", "--no-audit", "--no-fund"], "Installing dependencies (first run only)…");
}
const clients = ["till", "capital", "factory", "usdc-swap"];
if (clients.some((c) => !existsSync(join(root, "packages", c, "dist", "index.js")))) {
  run(["run", "build:clients"], "Building the contract clients (first run only)…");
}

// 2-3. Deployment check and keys (needs the SDK, so it's a separate script) ---------
const setup = spawnSync(process.execPath, [join(root, "scripts", "demo-setup.mjs")], {
  cwd: root,
  stdio: ["inherit", "pipe", "inherit"],
  encoding: "utf8",
});
if (setup.status !== 0) process.exit(setup.status ?? 1);
const keys = JSON.parse(setup.stdout.trim().split("\n").pop());

// 4. Start the API and the web app ---------------------------------------------
/** True if something answers on `port` at `host`. */
const inUse = (port, host) =>
  new Promise((res) => {
    const c = connect({ port, host });
    c.setTimeout(400);
    c.once("connect", () => (c.destroy(), res(true)));
    c.once("timeout", () => (c.destroy(), res(false)));
    c.once("error", () => res(false));
  });
/** True if we can listen on `port` on all interfaces. */
const canBind = (port) =>
  new Promise((res) => {
    const s = createServer().once("error", () => res(false)).once("listening", () => s.close(() => res(true)));
    s.listen(port);
  });
async function freePort(start, skip = []) {
  for (let p = start; p < start + 50; p++) {
    if (skip.includes(p)) continue;
    if ((await inUse(p, "127.0.0.1")) || (await inUse(p, "::1"))) continue;
    if (await canBind(p)) return p;
  }
  fail(`No free port near ${start}`);
}
const apiPort = await freePort(Number(process.env.PORT ?? 8787));
const webPort = await freePort(Number(process.env.WEB_PORT ?? 5173), [apiPort]);

const children = [];
function start(label, args, env, onOutput) {
  const c = npmCmd(args);
  const child = spawn(c.cmd, c.args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    shell: c.shell,
  });
  const tag = `\x1b[90m[${label}]\x1b[0m `;
  const out = (d) => {
    const text = d.toString();
    onOutput?.(text);
    process.stdout.write(text.replace(/^(?=.)/gm, tag));
  };
  child.stdout.on("data", out);
  child.stderr.on("data", out);
  child.on("exit", (code) => {
    if (!stopping) {
      console.error(`${label} stopped (exit ${code}). Stopping the demo.`);
      stop(1);
    }
  });
  children.push(child);
  return child;
}

let stopping = false;
function stop(code = 0) {
  stopping = true;
  for (const c of children) {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"], { stdio: "ignore" });
    else c.kill("SIGTERM");
  }
  process.exit(code);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

say(`Starting the API on port ${apiPort} (faucet, fee relayer, event indexer)…`);
start("api", ["run", "start", "-w", "@tillfront/server"], {
  PORT: String(apiPort),
  FAUCET_SECRET: keys.faucet,
  SPONSOR_SECRET: keys.sponsor,
});

// Wait for the API before starting the web app.
for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${apiPort}/api/health`);
    if (r.ok) break;
  } catch {
    /* not up yet */
  }
  await new Promise((r) => setTimeout(r, 500));
}

say(`Starting the web app on port ${webPort}…`);
// Wait for Vite to say it's listening on our port (not just any server on it).
const webReady = new Promise((resolve) => {
  start(
    "web",
    // --bypass-lock: allow it next to another Vite dev server of this project.
    ["run", "dev", "-w", "@tillfront/web", "--", "--port", String(webPort), "--strictPort", "--bypass-lock"],
    { API_PORT: String(apiPort) },
    (text) => {
      if (text.replace(/\x1b\[[0-9;]*m/g, "").includes(`:${webPort}/`)) resolve(true);
    },
  );
  setTimeout(() => resolve(false), 60_000);
});
if (!(await webReady)) fail("The web app didn't start within a minute.");
const url = `http://localhost:${webPort}`;
console.log(`
\x1b[32m✓ Mallow is running on Stellar testnet: ${url}\x1b[0m

  ${url}/merchant   open a till, ring up a sale, see the QR and payment page
  ${url}/lend       the lender vault, every merchant and the vault's activity
  http://localhost:${apiPort}/api/indexer   indexer status

  Pick "Try with a demo wallet" (no install) or "…with a passkey". Ctrl+C stops everything.
`);
