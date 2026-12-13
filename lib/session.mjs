/* Runs freecode (or anything else) in a real PTY and exposes its screen. */

import { EventEmitter } from "node:events";
import { spawn as spawnChild } from "node:child_process";
import { Screen } from "./vt.mjs";
import { classify } from "./classify.mjs";

const isWindows = process.platform === "win32";

let ptyLib = null;
let ptyTried = false;

async function loadPty() {
  if (ptyTried) return ptyLib;
  ptyTried = true;
  try {
    ptyLib = await import("node-pty");
  } catch {
    ptyLib = null;
  }
  return ptyLib;
}

export const KEYS = {
  esc: "\x1b",
  enter: "\r",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  tab: "\t",
  backtab: "\x1b[Z",
  ctrlc: "\x03",
  ctrlp: "\x10",
  ctrly: "\x19",
  newSession: "\x18\x0e",
  switchSession: "\x18\x0c",
  switchModel: "\x18\x0d"
};

export class Session extends EventEmitter {
  constructor({ command, cwd, cols = 84, rows = 32, env = {} }) {
    super();
    this.command = command;
    this.cwd = cwd;
    this.cols = cols;
    this.rows = rows;
    this.env = env;
    this.screen = new Screen(cols, rows);
    this.term = null;
    this.mode = "idle";
    this.running = false;
    this.startedAt = null;
    this.exitInfo = null;
    this.lastState = null;
    this.emitTimer = null;
    this.sawOutput = false;
  }

  get status() {
    if (!this.running) return this.exitInfo ? "exited" : "idle";
    return this.lastState?.busy ? "working" : "ready";
  }

  async start() {
    const lib = await loadPty();
    const options = {
      name: "xterm-256color",
      cols: this.cols,
      rows: this.rows,
      cwd: this.cwd,
      env: {
        ...process.env,
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
        FORCE_COLOR: "1",
        ...this.env
      }
    };

    try {
      if (lib && lib.spawn) {
        const { file, args } = this.#resolveCommand();
        this.term = lib.spawn(file, args, options);
        this.mode = "pty";
        this.term.onData((data) => this.#onData(data));
        this.term.onExit((event) => this.#onExit(event.exitCode, event.signal));
      } else {
        throw new Error("node-pty unavailable");
      }
    } catch (error) {
      // Fallback: pipes are not a TTY. freecode will likely refuse; say so clearly.
      const { file, args } = this.#resolveCommand();
      this.term = spawnChild(file, args, {
        cwd: this.cwd,
        env: options.env,
        stdio: ["pipe", "pipe", "pipe"],
        shell: false
      });
      this.mode = "pipe";
      this.pipeWarning = error.message || String(error);
      this.term.stdout.on("data", (chunk) => this.#onData(chunk.toString("utf8")));
      this.term.stderr.on("data", (chunk) => this.#onData(chunk.toString("utf8")));
      this.term.on("exit", (code, signal) => this.#onExit(code, signal));
    }

    this.running = true;
    this.startedAt = Date.now();
    this.emit("state", this.state());
    return this;
  }

  #resolveCommand() {
    const raw = this.command || "freecode";

    // explicit {file, args} — used by --demo, avoids all shell quoting
    if (raw && typeof raw === "object") {
      return { file: raw.file, args: raw.args || [] };
    }

    const parts = String(raw).match(/"[^"]*"|\S+/g) || [String(raw)];
    const first = parts[0].replace(/^"|"$/g, "");
    const args = parts.slice(1).map((part) => part.replace(/^"|"$/g, ""));

    if (isWindows) {
      const lower = first.toLowerCase();
      const needsShell = lower.endsWith(".cmd") || lower.endsWith(".bat") || !lower.endsWith(".exe");

      if (!needsShell) return { file: first, args };

      // npm global installs are .cmd shims, and bare names like `freecode`
      // need PATH lookup, so both must go through cmd. With /s, cmd strips the
      // first and last quote, so only add the wrapper when the line has spaces.
      const comspec = process.env.ComSpec || "cmd.exe";
      const quoted = [first, ...args]
        .map((part) => (/\s/.test(part) ? `"${part}"` : part))
        .join(" ");
      const line = /\s/.test(quoted) ? `"${quoted}"` : quoted;
      return { file: comspec, args: ["/d", "/s", "/c", line] };
    }

    return { file: first, args };
  }

  #onData(data) {
    this.sawOutput = true;
    this.screen.write(data);
    this.emit("data", data);
    this.#scheduleState();
  }

  #onExit(code, signal) {
    this.running = false;
    this.exitInfo = { code, signal, at: Date.now() };
    this.emit("exit", this.exitInfo);
    this.#flushState(true);
  }

  #scheduleState() {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.#flushState();
    }, 120);
  }

  #flushState(force = false) {
    const screen = this.screen;
    const result = classify(screen.allLines(), { selectedIndex: null, cols: screen.cols });
    const changed =
      force ||
      !this.lastState ||
      result.items.length !== this.lastState.items.length ||
      result.permission?.selected !== this.lastState.permission?.selected ||
      result.permission?.visible !== this.lastState.permission?.visible ||
      result.busy !== this.lastState.busy;

    if (!changed) {
      this.emit("tick", this.state({ light: true }));
      return;
    }

    this.lastState = result;
    this.emit("state", this.state());
  }

  state({ light = false } = {}) {
    const base = {
      running: this.running,
      mode: this.mode,
      status: this.status,
      busy: this.lastState?.busy ?? false,
      command: this.command,
      cwd: this.cwd,
      cols: this.screen.cols,
      rows: this.screen.rows,
      permission: this.lastState?.permission ?? null,
      exit: this.exitInfo,
      warning: this.pipeWarning || null,
      startedAt: this.startedAt
    };
    if (light) return base;
    return { ...base, items: this.lastState?.items ?? [] };
  }

  write(data) {
    if (!this.term || !this.running) return false;
    if (this.mode === "pty") this.term.write(data);
    else this.term.stdin?.write(data);
    return true;
  }

  async sendPrompt(text) {
    const clean = String(text ?? "").replace(/\r?\n/g, " ").trim();
    if (!clean) return false;
    // Let the composer take the whole line at once.
    this.write(clean);
    await delay(40);
    this.write("\r");
    return true;
  }

  async choosePermission(index) {
    const step = Math.max(0, Math.min(2, Number(index) || 0));
    for (let i = 0; i < step; i += 1) {
      this.write(KEYS.down);
      await delay(70);
    }
    await delay(60);
    this.write(KEYS.enter);
    return true;
  }

  resize(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.screen.resize(cols, rows);
    if (this.mode === "pty" && this.term?.resize) this.term.resize(cols, rows);
    this.#scheduleState();
  }

  async stop() {
    if (!this.term) return;

    // Ask politely first: the CLI quits on Ctrl+C, which avoids node-pty's
    // noisy ConPTY teardown path on Windows.
    try {
      if (this.mode === "pty") this.term.write("\x03");
      else this.term.stdin?.write("\x03");
    } catch {
      /* already gone */
    }

    await delay(400);

    try {
      if (this.mode === "pty") this.term.kill();
      else this.term.kill("SIGTERM");
    } catch {
      /* already gone */
    }
    this.running = false;
  }
}

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
