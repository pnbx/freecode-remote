#!/usr/bin/env node
/* freecode remote bridge.

   Runs freecode in a real PTY on this machine and exposes it over your local
   network so a phone can drive it.

   Why a PTY: freecode's CLI is interactive and its docs say piping input into it
   or scripting it is unsupported. A real terminal is the only supported surface,
   so this drives one and reads the screen.

   Usage:
     node bridge.mjs                 # runs `freecode` here
     node bridge.mjs --demo          # runs the bundled mock instead
     node bridge.mjs --cmd "freecode ~/code/app"
     node bridge.mjs --port 8787 --token 123456
*/

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { Session, KEYS } from "./lib/session.mjs";

const HERE = resolve(fileURLToPath(new URL(".", import.meta.url)));
const WEB = join(HERE, "web");

/* ── args ─────────────────────────────────────────────────────────────── */

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? null : (argv[i + 1] ?? true);
};

const DEMO = argv.includes("--demo");
const PORT = Number(flag("port") || process.env.PORT || 8787);
const TOKEN = String(flag("token") || process.env.FC_TOKEN || randomBytes(3).toString("hex"));
const COLS = Number(flag("cols") || 84);
const ROWS = Number(flag("rows") || 32);

const DEFAULT_CMD = DEMO
  ? { file: process.execPath, args: [join(HERE, "mock-freecode.mjs")] }
  : "freecode";

const COMMAND = flag("cmd") || process.env.FC_COMMAND || DEFAULT_CMD;
const COMMAND_LABEL = typeof COMMAND === "string" ? COMMAND : `${COMMAND.file} ${COMMAND.args.join(" ")}`;
const CWD = String(flag("cwd") || process.env.FC_CWD || process.cwd());

/* ── session ──────────────────────────────────────────────────────────── */

let session = null;
const clients = new Set();
let currentCommand = null; // set after first boot
let lastNotice = null;

function publish(event, payload) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    try {
      res.write(frame);
    } catch {
      clients.delete(res);
    }
  }
}

function missingBinaryHint(screenText) {
  const text = String(screenText);
  if (/is not recognized as an internal or external command|command not found|not recognized/i.test(text)) {
    return DEMO
      ? "The mock could not start."
      : "freecode isn't on this computer's PATH. Install it with `npm install -g freecode-sh`, open a new terminal, then restart this bridge. If it is installed, set the exact command in the menu.";
  }
  if (/login/i.test(text) && /freecode login/i.test(text)) {
    return "You may need to sign in first: run `freecode login` in a terminal on this computer.";
  }
  if (/EACCES|permission denied/i.test(text)) {
    return "Permission denied starting freecode. Try running the bridge from a normal terminal window.";
  }
  return null;
}

async function boot() {
  if (session) await session.stop();

  session = new Session({ command: currentCommand || COMMAND, cwd: CWD, cols: COLS, rows: ROWS });

  session.on("state", (state) => publish("state", state));
  session.on("tick", (state) => publish("tick", state));
  session.on("exit", (info) => {
    publish("exit", info);
    const hint = missingBinaryHint(session.screen.allLines().join("\n"));
    const message =
      hint || (DEMO ? "The mock session ended." : "freecode exited. Open the screen view to see why.");
    lastNotice = message;
    publish("notice", { message });
  });

  await session.start();
  if (!currentCommand) currentCommand = COMMAND;
  return session;
}

/* ── http ─────────────────────────────────────────────────────────────── */

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".ico": "image/x-icon"
};

function authorized(req, url) {
  const fromQuery = url.searchParams.get("t");
  const fromHeader = req.headers["x-token"];
  return fromQuery === TOKEN || fromHeader === TOKEN;
}

function json(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(data),
    "Cache-Control": "no-store"
  });
  res.end(data);
}

async function readBody(req, limit = 64 * 1024) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolveBody(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(new Error("invalid json"));
      }
    });
    req.on("error", reject);
  });
}

async function serveStatic(res, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = join(WEB, normalize(rel));
  if (!file.startsWith(WEB) || !existsSync(file)) return false;
  const body = await readFile(file);
  res.writeHead(200, {
    "Content-Type": TYPES[extname(file)] || "application/octet-stream",
    "Cache-Control": "no-cache"
  });
  res.end(body);
  return true;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const path = url.pathname;

  // The page itself is public; only the API needs the token, so a wrong or
  // missing token fails loudly instead of silently doing nothing.
  if (path === "/" || TYPES[extname(path)]) {
    if (path === "/sw.js") { res.writeHead(404).end(); return; }
    if (await serveStatic(res, path)) return;
  }

  if (path === "/api/ping") {
    return json(res, 200, { ok: true, demo: DEMO, authorized: authorized(req, url) });
  }

  if (!authorized(req, url)) return json(res, 401, { error: "unauthorized" });

  if (path === "/api/state") {
    return json(res, 200, {
      ...session.state(),
      notice: lastNotice,
      demo: DEMO,
      command: currentCommand || COMMAND_LABEL,
      cwd: CWD,
      cols: session.cols,
      rows: session.rows,
      screen: session.screen.snapshot()
    });
  }

  if (path === "/api/stream" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    });
    res.write("retry: 2000\n\n");
    clients.add(res);
    res.write(`event: state\ndata: ${JSON.stringify({ ...session.state(), demo: DEMO, notice: lastNotice })}\n\n`);
    const beat = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        /* closed */
      }
    }, 20000);
    req.on("close", () => {
      clearInterval(beat);
      clients.delete(res);
    });
    return;
  }

  if (path === "/api/screen") {
    return json(res, 200, session.screen.snapshot());
  }

  if (req.method === "POST") {
    let body;
    try {
      body = await readBody(req);
    } catch (error) {
      return json(res, 400, { error: String(error.message) });
    }

    if (path === "/api/prompt") {
      // A TUI permission dialog swallows the next Enter, which would silently
      // approve whatever option is highlighted. Refuse instead.
      if (session.lastState?.permission?.visible) {
        return json(res, 409, { ok: false, error: "permission-pending" });
      }
      const ok = await session.sendPrompt(body.text);
      return json(res, ok ? 200 : 409, { ok, status: session.state().status });
    }

    if (path === "/api/keys") {
      // named keys, or a raw string for the terminal view
      if (typeof body.key === "string") {
        const seq = KEYS[body.key];
        if (!seq) return json(res, 400, { error: `unknown key: ${body.key}` });
        session.write(seq);
        return json(res, 200, { ok: true });
      }
      if (typeof body.data === "string") {
        session.write(body.data);
        return json(res, 200, { ok: true });
      }
      return json(res, 400, { error: "expected key or data" });
    }

    if (path === "/api/permission") {
      const ok = await session.choosePermission(body.index);
      return json(res, 200, { ok });
    }

    if (path === "/api/resize") {
      session.resize(Number(body.cols) || COLS, Number(body.rows) || ROWS);
      return json(res, 200, { ok: true });
    }

    if (path === "/api/restart") {
      await boot();
      lastNotice = null;
      publish("state", { ...session.state(), demo: DEMO, command: COMMAND_LABEL });
      return json(res, 200, { ok: true });
    }

    if (path === "/api/command") {
      const next = String(body.command || "").trim();
      if (!next) return json(res, 400, { error: "empty command" });
      currentCommand = next;
      await boot();
      lastNotice = null;
      publish("state", { ...session.state(), demo: DEMO, command: next });
      return json(res, 200, { ok: true, command: next });
    }

    return json(res, 404, { error: "not found" });
  }

  return json(res, 404, { error: "not found" });
});

/* ── start ────────────────────────────────────────────────────────────── */

function lanAddresses() {
  const out = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === "IPv4" && !net.internal) out.push(net.address);
    }
  }
  // prefer a real private range over link-local 169.254.x
  const score = (ip) => (/^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 0 : 1);
  return out.sort((a, b) => score(a) - score(b));
}

await boot();

server.listen(PORT, "0.0.0.0", async () => {
  const lan = lanAddresses()[0] || "localhost";
  const url = `http://${lan}:${PORT}/?t=${TOKEN}`;

  console.log("");
  console.log("  freecode remote");
  console.log("  ─────────────────────────────────────────────");
  console.log(`  command   ${COMMAND_LABEL}`);
  console.log(`  folder    ${CWD}`);
  console.log(`  mode      ${DEMO ? "demo (mock TUI)" : "live"} · ${session.mode.toUpperCase()}`);
  console.log("");
  console.log(`  On this machine   http://localhost:${PORT}/?t=${TOKEN}`);
  console.log(`  On your phone     ${url}`);
  console.log("");

  try {
    const qrcode = await import("qrcode");
    const art = await qrcode.toString(url, { type: "terminal", small: true });
    console.log(art);
  } catch {
    console.log("  (install qrcode to get a scannable code here)");
  }

  console.log("  Scan that with your phone camera. Both devices must be on the same Wi-Fi.");
  console.log("  Press Ctrl+C here to stop.\n");

  if (session.mode === "pipe") {
    console.log("  ! node-pty is not available, so freecode is running without a real");
    console.log("    terminal. Interactive use will probably fail. Run `npm install` in");
    console.log("    this folder and try again.\n");
  }
});

process.on("SIGINT", async () => {
  console.log("\n  stopping…");
  await session?.stop();
  process.exit(0);
});

process.on("uncaughtException", (error) => {
  // node-pty's Windows console helper can throw while tearing down.
  if (String(error?.message).includes("AttachConsole")) return;
  console.error(error);
});

process.on("unhandledRejection", (error) => {
  if (String(error?.message).includes("AttachConsole")) return;
  console.error(error);
});
